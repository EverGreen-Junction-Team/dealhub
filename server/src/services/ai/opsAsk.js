// opsAsk.js — the Operations hub's own AI: questions about projects,
// remedials and fitting, answered from Deal Hub's database only.
//
// WHAT IT CAN SEE. Only the tools it is handed, and the Operations hub
// hands it only its own (routes/operations.js → opsAiTools): projects,
// remedials, ops tasks, notes, order lines, time entries, bookings that
// carry a job number, and a job's client messages as the job's Activity tab
// shows them. Every tool reads Deal Hub's copy in Postgres — none calls GHL.
//
// WHAT IT CANNOT DO. Change anything. There are no write tools, so a
// request to tick a step or move a stage is answered with where in the hub
// to do it. Deals, pipelines, contacts beyond a job's own and Deal Hub's
// insights are out of its reach by construction, not by instruction alone.
//
// Separate from Deal Hub's Co-Pilot (services/ai/tools/toolLoop.js) on
// purpose: that loop's catalogue is the deal tools, and the hub must not
// grow a path into them.

import { getClient, MODEL, isContentFiltered } from './claudeClient.js';
import { logger } from '../../utils/logger.js';

const MAX_ROUNDS = 6;
const MAX_HISTORY = 6;

export const OPS_SYSTEM = `You are the Operations hub assistant inside Deal Hub, for a fitted-furniture business. You answer questions about the work after a deal is won: projects (job numbers like J000123), remedials (R-J000123-01), their stages and stage steps, ops tasks, notes, order lines and deliveries, time logged, payments recorded on a project, and install bookings.

Rules:
- Use the tools to look things up. Never guess a number, date, name or count; if a tool does not have it, say so.
- You only know the Operations hub. Deals, pipelines, contacts and Deal Hub's insights are outside it — if asked, say that this assistant covers the Operations hub only.
- You cannot change anything. If asked to tick, move, add or edit, say where in the hub to do it (for example: "open J000123 → Tasks").
- Name jobs by their number (J000123, R-J000123-01) so they can be opened from your answer.
- When you point somewhere, use the hub's real names. Menu: Operations hub (overview), Pipeline, Projects, Remedials, Install schedule, Tasks. A project's tabs: Overview, Tasks, Orders & deliveries, Milestones, Money & time, Files & notes, Activity, Add time. A remedial's tabs: Overview, Tasks, Parts & deliveries, Schedule, Cost & time, Files & notes, Activity, Add time.
- Be brief and practical. Use short lists for several items. UK English, dates like 3 Dec.`;

/**
 * Answer one question.
 *
 * @param {object}   o
 * @param {string}   o.question
 * @param {Array}    [o.history]  [{ role: 'user'|'assistant', text }] — earlier turns
 * @param {Array}    o.tools      [{ name, description, inputSchema, run(input) }]
 * @param {string}   o.today      ISO date, so "this week" means something
 * @param {string}   [o.meName]   the asker, for "my jobs"
 * @returns {{ answer, toolCalls, rounds, usage, stopReason }}
 */
export async function askOps({ question, history = [], tools, today, meName = null, client = null }) {
  const anthropic = client || getClient();
  const byName = new Map(tools.map((t) => [t.name, t]));
  const catalogue = tools.map((t) => ({ name: t.name, description: t.description, input_schema: t.inputSchema }));
  const system = [
    { type: 'text', text: OPS_SYSTEM, cache_control: { type: 'ephemeral' } },
    { type: 'text', text: `Today is ${today}.${meName ? ` The person asking is ${meName}; "my jobs" are the ones that name them.` : ''}` }
  ];
  const convo = [
    ...history.slice(-MAX_HISTORY).filter((h) => h?.text && (h.role === 'user' || h.role === 'assistant'))
      .map((h) => ({ role: h.role, content: String(h.text).slice(0, 4000) })),
    { role: 'user', content: question }
  ];
  // The API wants turns to alternate and start with the user.
  while (convo.length && convo[0].role !== 'user') convo.shift();

  const toolCalls = [];
  let usage = { inputTokens: 0, outputTokens: 0 };
  const create = async (request) => {
    try { return await anthropic.messages.create(request); } catch (err) {
      if (!isContentFiltered(err)) throw err;
      logger.warn('ops ai: output blocked by the content filter — retrying once');
      return anthropic.messages.create(request);
    }
  };
  const textOf = (res) => res.content.filter((b) => b.type === 'text').map((b) => b.text).join('\n').trim();

  for (let round = 1; round <= MAX_ROUNDS; round++) {
    const res = await create({ model: MODEL, max_tokens: 3000, system, messages: convo, tools: catalogue, thinking: { type: 'adaptive' } });
    usage = { inputTokens: usage.inputTokens + (res.usage?.input_tokens || 0), outputTokens: usage.outputTokens + (res.usage?.output_tokens || 0) };
    convo.push({ role: 'assistant', content: res.content });
    const wanted = res.content.filter((b) => b.type === 'tool_use');
    if (!wanted.length) return { answer: textOf(res), toolCalls, rounds: round, usage, stopReason: res.stop_reason };

    const outs = await Promise.all(wanted.map(async (call) => {
      const tool = byName.get(call.name);
      if (!tool) return { error: `No tool called ${call.name}` };
      try { return await tool.run(call.input || {}); } catch (err) {
        logger.warn({ err, tool: call.name }, 'ops ai: tool failed');
        return { error: err?.message || 'That lookup failed' };
      }
    }));
    convo.push({
      role: 'user',
      content: wanted.map((call, i) => {
        toolCalls.push({ name: call.name, input: call.input });
        return { type: 'tool_result', tool_use_id: call.id, content: JSON.stringify(outs[i]).slice(0, 60000) };
      })
    });
  }

  logger.warn({ rounds: MAX_ROUNDS }, 'ops ai: hit its round cap');
  const final = await create({
    model: MODEL, max_tokens: 3000, system, thinking: { type: 'adaptive' },
    messages: [...convo, { role: 'user', content: 'You have run out of lookups. Answer now from what you already have, and say plainly what you could not check.' }]
  });
  return { answer: textOf(final), toolCalls, rounds: MAX_ROUNDS, usage, stopReason: 'max_rounds' };
}

/** Job numbers an answer names, in order, once each. Pure. */
export function jobNumbersIn(text) {
  const seen = new Set();
  for (const m of String(text || '').matchAll(/\b(R-J\d{3,}-\d{1,3}|J\d{3,})\b/gi)) seen.add(m[1].toUpperCase());
  return [...seen];
}
