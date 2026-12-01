import {isIP} from 'node:net';
import {domainToASCII} from 'node:url';
import {targetError, threats, types} from '../public/rules.mjs';

export const maxFileBytes = 2_000_000;
const signatures = {
  jpg: [0xff, 0xd8, 0xff],
  jpeg: [0xff, 0xd8, 0xff],
  png: [137, 80, 78, 71, 13, 10, 26, 10],
  pdf: [37, 80, 68, 70, 45]
};

export class InputError extends Error {}

export function validateBatch(body) {
  const {type, targets, threat, reason, terms, attachment} = body ?? {};
  if (!types.includes(type)) throw new InputError('Choose a submission type.');
  if (!threats.includes(threat)) throw new InputError('Choose a threat type.');
  if (typeof reason !== 'string' || !reason.trim()) throw new InputError('Enter a reason.');
  if (reason.length > 2000) throw new InputError('Reason exceeds the 2,000-character limit.');
  if (terms !== true) throw new InputError('Accept the processing terms.');
  if (typeof targets !== 'string') throw new InputError('Enter at least one target.');
  const lines = targets.split(/\r\n?|\n/).map(line => line.trim()).filter(Boolean);
  if (!lines.length || lines.length > 500) throw new InputError('Enter 1 to 500 targets.');
  return {
    type, threat, reason: reason.trim(), attachment: validateFile(attachment),
    jobs: lines.map(target => ({target, error: targetError(type, target, isIP, domainToASCII)}))
  };
}

function validateFile(file) {
  if (file == null) return null;
  if (typeof file.name !== 'string' || !/^[^/\\\x00-\x1f:]{1,255}$/.test(file.name)) {
    throw new InputError('Invalid attachment filename.');
  }
  const signature = Object.hasOwn(signatures, file.name.split('.').at(-1).toLowerCase()) &&
    file.name.includes('.') && signatures[file.name.split('.').at(-1).toLowerCase()];
  if (!signature) throw new InputError('Unsupported attachment extension. Choose JPG, JPEG, PNG or PDF.');
  if (typeof file.data !== 'string' || !file.data.length) throw new InputError('The attachment is empty or unreadable.');
  if (file.data.length > Math.ceil(maxFileBytes / 3) * 4) throw new InputError('Attachment exceeds the 2,000,000-byte limit.');
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(file.data)) throw new InputError('Attachment encoding is invalid.');
  const data = Buffer.from(file.data, 'base64');
  if (data.length > maxFileBytes) throw new InputError('Attachment exceeds the 2,000,000-byte limit.');
  if (data.toString('base64') !== file.data) throw new InputError('Attachment encoding is invalid.');
  if (!signature.every((byte, i) => data[i] === byte)) throw new InputError('Attachment file signature is invalid.');
  return {name: file.name, data};
}
