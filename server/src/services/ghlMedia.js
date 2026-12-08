// ghlMedia.js — the sub-account's GHL Media Library, for Support Hub files.
//
//   POST   /medias/upload-file   multipart: file, hosted=false, name, parentId → { fileId, url }
//   GET    /medias/files         ?altId&altType=location&type=folder&query     (find our folder)
//   POST   /medias/folder        { altId, altType: 'location', name }          (make it)
//   DELETE /medias/{id}          ?altId&altType=location                       (an upload nobody posted)
//
// SCOPES. medias.write (upload, delete) and medias.readonly (find the
// folder). Every call passes refreshOn401: false, so an install that has not
// approved them yet gets a plain "not approved" answer, and the install is
// never flagged reauth_required over it.
//
// LIMITS. GHL takes up to 25 MB a file, and up to 500 MB for a video.
//
// THE BYTES are streamed from multer's temp file, never read into memory,
// and are never retried: a stream cannot be sent twice, and a retried POST
// could leave two copies in the library.
//
// THE URL GHL answers is a public storage link: anyone holding it can open
// the file. It is long and unguessable, and only goes to people who can see
// the request.

import fs from 'node:fs';
import FormData from 'form-data';
import { getActiveInstall, ghlRequest } from './ghlClient.js';
import { logger } from '../utils/logger.js';

const VERSION = '2021-07-28';
export const FOLDER_NAME = 'Support Hub';
const UPLOAD_TIMEOUT_MS = 10 * 60 * 1000;

export class MediaError extends Error {
  constructor(status, message) {
    super(message);
    this.name = 'MediaError';
    this.status = status;
  }
}

const NOT_APPROVED = 'Files cannot be saved to the CRM yet: the app\'s Media Library permission has not been approved for this sub-account. Share a link instead for now.';

/** The sub-account's install, or a refusal a person can act on. */
export async function installFor(locationId) {
  const install = await getActiveInstall(locationId);
  if (!install) {
    throw new MediaError(409, 'This sub-account\'s CRM connection needs reauthorising before files can be attached. Share a link instead for now.');
  }
  return install;
}

const folders = new Map(); // locationId → folder id, for the life of the process

/**
 * The "Support Hub" folder in the sub-account's Media Library, found or made.
 * Null when neither works: the file then goes to the library's top level,
 * which is untidy but loses nothing.
 */
export async function supportFolder(install) {
  const loc = install.location_id;
  if (folders.has(loc)) return folders.get(loc);
  let id = null;
  try {
    const q = new URLSearchParams({
      altId: loc, altType: 'location', type: 'folder', query: FOLDER_NAME, sortBy: 'createdAt', sortOrder: 'asc'
    });
    const { data } = await ghlRequest(install, {
      method: 'GET', url: `/medias/files?${q.toString()}`, headers: { Version: VERSION }, refreshOn401: false
    });
    const list = Array.isArray(data?.files) ? data.files : Array.isArray(data) ? data : [];
    const found = list.find((f) => f?.name === FOLDER_NAME && !f.deleted && !f.parentId);
    id = found?._id || found?.id || null;
    if (!id) {
      const { data: made } = await ghlRequest(install, {
        method: 'POST', url: '/medias/folder',
        data: { altId: loc, altType: 'location', name: FOLDER_NAME },
        headers: { Version: VERSION }, refreshOn401: false, 'axios-retry': { retries: 0 }
      });
      id = made?._id || made?.id || made?.folder?._id || null;
    }
  } catch (err) {
    logger.warn({ locationId: loc, status: err.response?.status, body: err.response?.data, code: err.code },
      'ghlMedia: Support Hub folder not found or made — uploading to the top level');
  }
  if (id) folders.set(loc, id);
  return id;
}

/** Upload one file from disk; answers GHL's { fileId, url }. */
export async function uploadFile(install, { path, name, contentType, size, parentId }) {
  const form = new FormData();
  form.append('file', fs.createReadStream(path), { filename: name, contentType, knownLength: size });
  form.append('hosted', 'false');
  form.append('name', name);
  if (parentId) form.append('parentId', parentId);
  let data;
  try {
    ({ data } = await ghlRequest(install, {
      method: 'POST',
      url: '/medias/upload-file',
      data: form,
      headers: { ...form.getHeaders(), 'Content-Length': form.getLengthSync(), Version: VERSION },
      refreshOn401: false,
      maxBodyLength: Infinity,
      maxContentLength: Infinity,
      timeout: UPLOAD_TIMEOUT_MS,
      'axios-retry': { retries: 0 }
    }));
  } catch (err) {
    const status = err.response?.status;
    const said = err.response?.data?.message;
    logger.warn({ locationId: install.location_id, status, body: err.response?.data, code: err.code, bytes: size },
      'ghlMedia: upload refused');
    if (err.code === 'GHL_SCOPE_MISSING' || status === 401 || status === 403) throw new MediaError(409, NOT_APPROVED);
    if (status === 413) throw new MediaError(413, `${name} is too large for the CRM's Media Library. Share it as a link instead (a Loom, Drive or YouTube link).`);
    if (status && status >= 400 && status < 500) {
      const why = Array.isArray(said) ? said.join('; ') : typeof said === 'string' ? said : '';
      throw new MediaError(400, `The CRM's Media Library would not take ${name}${why ? `: ${why}` : '.'}`);
    }
    throw new MediaError(502, `The CRM did not take ${name}. Nothing was attached; try again.`);
  }
  if (!data?.fileId || !data?.url) {
    logger.warn({ locationId: install.location_id, data }, 'ghlMedia: upload answered without a file id or url');
    throw new MediaError(502, `The CRM did not take ${name}. Nothing was attached; try again.`);
  }
  return { fileId: String(data.fileId), url: String(data.url) };
}

/** Remove a file from the library (an upload nobody posted). */
export async function deleteFile(install, fileId) {
  const q = new URLSearchParams({ altId: install.location_id, altType: 'location' });
  await ghlRequest(install, {
    method: 'DELETE', url: `/medias/${encodeURIComponent(fileId)}?${q.toString()}`,
    headers: { Version: VERSION }, refreshOn401: false
  });
}
