// Documents joints à un article : on en extrait le TEXTE (jamais de fichier conservé).
// Formats : .txt .md .csv .json .html .htm .docx (Word). Les PDF ne sont pas lus : copier le texte dans un .txt ou .docx.
const zlib = require('zlib');
const cheerio = require('cheerio');

const MAX_FILES = 5;
const MAX_FILE_CHARS = 20000;   // par document
const MAX_TOTAL_CHARS = 40000;  // pour tous les documents d'un article
const MAX_BYTES = 5 * 1024 * 1024;
const TEXT_EXT = new Set(['txt', 'md', 'csv', 'json', 'html', 'htm']);

const xmlDecode = (t) => t.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n))).replace(/&amp;/g, '&');

// Lecture minimale d'un fichier .docx (archive zip) : on ne lit que word/document.xml.
function docxText(buf) {
  const eocd = buf.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  if (eocd < 0) throw new Error('Ce fichier n\'est pas un document Word (.docx) valide.');
  const entries = buf.readUInt16LE(eocd + 10);
  let p = buf.readUInt32LE(eocd + 16);
  for (let n = 0; n < entries; n++) {
    if (buf.readUInt32LE(p) !== 0x02014b50) break;
    const method = buf.readUInt16LE(p + 10), comp = buf.readUInt32LE(p + 20);
    const nameLen = buf.readUInt16LE(p + 28), extraLen = buf.readUInt16LE(p + 30), commentLen = buf.readUInt16LE(p + 32), local = buf.readUInt32LE(p + 42);
    const name = buf.slice(p + 46, p + 46 + nameLen).toString('utf8');
    p += 46 + nameLen + extraLen + commentLen;
    if (name !== 'word/document.xml') continue;
    const start = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
    const raw = buf.slice(start, start + comp);
    const xml = (method === 0 ? raw : zlib.inflateRawSync(raw, { maxOutputLength: 20 * 1024 * 1024 })).toString('utf8');
    return xmlDecode(xml.replace(/<w:tab\/>/g, '\t').replace(/<w:(br|cr)\/>/g, '\n').replace(/<\/w:p>/g, '\n').replace(/<[^>]+>/g, ''));
  }
  throw new Error('Texte introuvable dans ce document Word.');
}

// Retourne { text, truncated }. Lève une erreur au message clair.
function extractText(name, buf) {
  if (!Buffer.isBuffer(buf) || !buf.length) throw new Error('Le fichier est vide.');
  if (buf.length > MAX_BYTES) throw new Error('Ce fichier dépasse 5 Mo.');
  const ext = String(name || '').toLowerCase().split('.').pop();
  let text;
  if (ext === 'docx') text = docxText(buf);
  else if (ext === 'pdf') throw new Error('Les PDF ne sont pas lus. Copiez le texte dans un fichier .txt ou .docx, ou collez-le dans les consignes.');
  else if (TEXT_EXT.has(ext)) {
    if (buf.slice(0, 4096).includes(0)) throw new Error('Ce fichier n\'est pas un fichier texte.');
    text = buf.toString('utf8');
    if (ext === 'html' || ext === 'htm') { const $ = cheerio.load(text); $('script, style, noscript, template').remove(); text = $('body').text() || $.root().text(); }
  } else throw new Error('Format non pris en charge. Utilisez .txt, .md, .csv, .docx ou .html.');
  text = text.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '').replace(/\r\n/g, '\n').replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
  if (!text) throw new Error('Aucun texte trouvé dans ce fichier.');
  const truncated = text.length > MAX_FILE_CHARS;
  return { text: text.slice(0, MAX_FILE_CHARS), truncated };
}

// Nettoie la liste de documents reçue : 5 au maximum, 20 000 caractères chacun, 40 000 au total.
function cleanDocuments(list) {
  if (!Array.isArray(list)) return [];
  const out = []; let total = 0;
  for (const d of list.slice(0, MAX_FILES)) {
    if (!d || typeof d.text !== 'string') continue;
    const name = String(d.name || 'document').replace(/[\u0000-\u001f\u007f<>]/g, '').slice(0, 80);
    const room = MAX_TOTAL_CHARS - total;
    if (room <= 0) break;
    const text = d.text.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '').trim().slice(0, Math.min(MAX_FILE_CHARS, room));
    if (!text) continue;
    total += text.length;
    out.push({ name, text });
  }
  return out;
}

module.exports = { extractText, cleanDocuments, docxText, MAX_FILES, MAX_FILE_CHARS, MAX_TOTAL_CHARS };
