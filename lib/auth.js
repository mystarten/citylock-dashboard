// Authentification par identifiant et mot de passe, cookie signé (HMAC), sans dépendance.
// Chaque connexion crée une SESSION identifiée (prénom + appareil) : on voit qui est connecté, depuis quel appareil,
// et ce que la personne est en train de faire. Le nombre d'appareils connectés en même temps est limité (2 par défaut).
const crypto = require('crypto');

const COOKIE = 'cl_session';
const SESSION_MS = 12 * 3600 * 1000;      // sans « se souvenir de moi »
const REMEMBER_MS = 30 * 24 * 3600 * 1000; // avec « se souvenir de moi » : 30 jours
const ACTIVE_MS = 90 * 1000;               // un appareil est « connecté » s'il a donné signe de vie il y a moins de 90 s
const attempts = new Map(); // ip -> {count, first}
const sessions = new Map(); // sid -> { sid, name, device, createdAt, lastSeen, view, detail }
const revoked = new Set();  // sessions déconnectées à distance

const maxDevices = () => Math.max(1, Number(process.env.MAX_DEVICES) || 2);

function sign(value) {
  return crypto.createHmac('sha256', process.env.SESSION_SECRET).update(value).digest('base64url');
}
function safeEqual(a, b) {
  const ha = crypto.createHash('sha256').update(String(a)).digest();
  const hb = crypto.createHash('sha256').update(String(b)).digest();
  return crypto.timingSafeEqual(ha, hb);
}
function parseCookies(header) {
  const out = {};
  for (const part of String(header || '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}

// « Chrome sur Windows », « Safari sur iPhone »... (jamais l'adresse IP)
function deviceLabel(ua) {
  const u = String(ua || '');
  const os = /iPhone/.test(u) ? 'iPhone' : /iPad/.test(u) ? 'iPad' : /Android/.test(u) ? 'Android' : /Windows/.test(u) ? 'Windows' : /Mac OS X|Macintosh/.test(u) ? 'Mac' : /Linux/.test(u) ? 'Linux' : 'appareil inconnu';
  const br = /Edg\//.test(u) ? 'Edge' : /OPR\/|Opera/.test(u) ? 'Opera' : /Firefox\//.test(u) ? 'Firefox' : /Chrome\/|CriOS/.test(u) ? 'Chrome' : /Safari\//.test(u) ? 'Safari' : 'navigateur';
  return `${br} sur ${os}`;
}
const cleanName = (n, fallback) => String(n || '').replace(/[\u0000-\u001f\u007f<>]/g, '').replace(/\s+/g, ' ').trim().slice(0, 30) || fallback;

// Lit le cookie : retourne { sid, name, exp } ou null.
function readCookie(req) {
  const raw = parseCookies(req.headers.cookie)[COOKIE];
  if (!raw) return null;
  const dot = raw.lastIndexOf('.');
  if (dot < 1) return null;
  const body = raw.slice(0, dot), sig = raw.slice(dot + 1);
  if (!safeEqual(sig, sign(body))) return null;
  let p; try { p = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')); } catch { return null; }
  if (!p || typeof p.sid !== 'string' || Number(p.exp) <= Date.now()) return null;
  return { sid: p.sid, name: String(p.name || ''), exp: Number(p.exp) };
}

const activeSessions = (now = Date.now()) => [...sessions.values()].filter((s) => now - s.lastSeen < ACTIVE_MS);

// Session de la requête (la met à jour). Après un redémarrage du serveur la liste est vide : une session au cookie valide est
// ré-enregistrée, sauf si la limite d'appareils est déjà atteinte par d'autres.
function sessionOf(req) {
  const c = readCookie(req);
  if (!c || revoked.has(c.sid)) return null;
  let s = sessions.get(c.sid);
  if (!s) {
    if (activeSessions().length >= maxDevices()) return null;
    s = { sid: c.sid, name: c.name || 'Utilisateur', device: deviceLabel(req.headers['user-agent']), createdAt: Date.now(), lastSeen: Date.now(), view: '', detail: '' };
    sessions.set(c.sid, s);
  }
  s.lastSeen = Date.now();
  return s;
}
const isAuthenticated = (req) => !!sessionOf(req);

function tooManyAttempts(ip) {
  const a = attempts.get(ip);
  if (!a) return false;
  if (Date.now() - a.first > 15 * 60 * 1000) { attempts.delete(ip); return false; }
  return a.count >= 5;
}

// Comptes : DASHBOARD_USER / DASHBOARD_PASSWORD, et (facultatif) DASHBOARD_USER2 / DASHBOARD_PASSWORD2.
function accounts() {
  const list = [[process.env.DASHBOARD_USER, process.env.DASHBOARD_PASSWORD]];
  if (process.env.DASHBOARD_USER2 && process.env.DASHBOARD_PASSWORD2) list.push([process.env.DASHBOARD_USER2, process.env.DASHBOARD_PASSWORD2]);
  return list;
}

function login(req, res, username, password, remember, displayName) {
  const ip = req.ip;
  if (tooManyAttempts(ip)) return { ok: false, status: 429, error: 'Trop de tentatives. Réessayez dans 15 minutes.' };
  const hit = typeof username === 'string' && typeof password === 'string'
    ? accounts().find(([u, p]) => safeEqual(username.trim(), u || '') & safeEqual(password, p || '')) : null; // & : les deux comparaisons sont toujours faites
  if (!hit) {
    const a = attempts.get(ip) || { count: 0, first: Date.now() };
    a.count += 1;
    attempts.set(ip, a);
    return { ok: false, status: 401, error: 'Identifiant ou mot de passe incorrect.' };
  }
  attempts.delete(ip);
  const name = cleanName(displayName, username.trim());
  // Même appareil qui se reconnecte : on garde sa place. Sinon, la limite d'appareils s'applique.
  const prev = readCookie(req);
  const others = activeSessions().filter((s) => !prev || s.sid !== prev.sid);
  if (others.length >= maxDevices()) {
    return { ok: false, status: 409, refused: true, name, error: `${others.length === 1 ? 'Un appareil est' : others.length + ' appareils sont'} déjà connecté${others.length > 1 ? 's' : ''} (${others.map((s) => `${s.name}, ${s.device}`).join(' ; ')}). La limite est de ${maxDevices()} appareils : demandez à l'un d'eux de se déconnecter.`, connected: others.map((s) => ({ name: s.name, device: s.device })) };
  }
  if (prev) sessions.delete(prev.sid); // le même appareil remplace sa session au lieu d'en ajouter une
  const sid = crypto.randomUUID();
  const maxAge = remember ? REMEMBER_MS : SESSION_MS;
  const exp = Date.now() + maxAge;
  const body = Buffer.from(JSON.stringify({ sid, name, exp })).toString('base64url');
  res.cookie(COOKIE, `${body}.${sign(body)}`, { httpOnly: true, sameSite: 'strict', secure: req.secure, maxAge, path: '/' });
  const s = { sid, name, device: deviceLabel(req.headers['user-agent']), createdAt: Date.now(), lastSeen: Date.now(), view: '', detail: '' };
  sessions.set(sid, s);
  return { ok: true, session: s };
}

function logout(req, res) {
  const c = readCookie(req);
  if (c) sessions.delete(c.sid);
  res.clearCookie(COOKIE, { path: '/' });
  return c;
}

function requireAuth(req, res, next) {
  const s = sessionOf(req);
  if (s) { req.session = s; return next(); }
  const c = readCookie(req);
  if (c && !revoked.has(c.sid)) return res.status(403).json({ error: `La limite de ${maxDevices()} appareils connectés est atteinte. Réessayez dans une minute, ou demandez à un autre appareil de se déconnecter.` });
  res.status(401).json({ error: 'Connexion requise.' });
}

// Présence : ce que la personne est en train de faire (envoyé par l'interface toutes les 20 s).
function setPresence(s, view, detail) {
  if (!s) return;
  s.view = String(view || '').slice(0, 30);
  s.detail = String(detail || '').replace(/[\u0000-\u001f\u007f<>]/g, '').slice(0, 120);
}
const presenceList = (meSid) => activeSessions().map((s) => ({ sid: s.sid, name: s.name, device: s.device, since: s.createdAt, lastSeen: s.lastSeen, view: s.view, detail: s.detail, me: s.sid === meSid }));
function disconnect(sid) { if (!sessions.has(sid)) return null; const s = sessions.get(sid); sessions.delete(sid); revoked.add(sid); return s; }

module.exports = { isAuthenticated, login, logout, requireAuth, sessionOf, setPresence, presenceList, disconnect, maxDevices, deviceLabel, _reset: () => { sessions.clear(); revoked.clear(); attempts.clear(); } };
