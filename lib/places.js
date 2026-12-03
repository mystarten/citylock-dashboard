// Zone d'intervention de Citylock (liste validée par Laurent). Chaque lieu a sa formule française correcte.
// Sans cette formule, l'IA écrit « alarme ... le Vésinet » ou « à Yvelines » : on lui donne donc la phrase toute faite.
const DEPARTMENTS = [
  ['Yvelines', 'dans les Yvelines', ['Chatou', 'Croissy-sur-Seine', 'Le Vésinet', 'Montesson', 'Carrières-sur-Seine', 'Bougival', 'Le Port-Marly', 'Le Pecq', 'Houilles', 'Louveciennes', 'Saint-Germain-en-Laye', 'La Celle-Saint-Cloud', 'Le Mesnil-le-Roi', 'Marly-le-Roi', 'Sartrouville', 'Mareil-Marly', 'Maisons-Laffitte', "L'Étang-la-Ville", 'Bailly', 'Le Chesnay-Rocquencourt', 'Noisy-le-Roi', 'Chambourcy', 'Poissy']],
  ['Hauts-de-Seine', 'dans les Hauts-de-Seine', ['Rueil-Malmaison', 'Nanterre', 'Suresnes', 'Garches', 'Vaucresson', 'Puteaux', 'La Garenne-Colombes', 'Marnes-la-Coquette', 'Saint-Cloud', 'Courbevoie', "Ville-d'Avray", 'Colombes', 'Neuilly-sur-Seine', 'Sèvres', 'Bois-Colombes', 'Boulogne-Billancourt', 'Chaville', 'Levallois-Perret', 'Asnières-sur-Seine']],
  ["Val-d'Oise", "dans le Val-d'Oise", ['Bezons', 'Argenteuil', 'La Frette-sur-Seine']],
  ['Paris', 'à Paris', ['Paris 7e arrondissement', 'Paris 8e arrondissement', 'Paris 16e arrondissement', 'Paris 17e arrondissement']],
];

const norm = (t) => String(t || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[’`]/g, "'").replace(/\s+/g, ' ').trim();
const ALL = DEPARTMENTS.flatMap(([dept, deptPhrase, names]) => names.map((name) => ({ name, dept, deptPhrase })));

// Nom canonique si la ville est dans la zone (casse, accents et « le/la » ignorés) ; sinon le nom saisi, nettoyé.
function canonicalCity(input) {
  const raw = String(input || '').replace(/[\u0000-\u001f\u007f<>]/g, '').replace(/\s+/g, ' ').trim().slice(0, 60);
  if (!raw) return '';
  const k = norm(raw).replace(/^(le|la|les|l') ?/, '');
  const hit = ALL.find((p) => norm(p.name).replace(/^(le|la|les|l') ?/, '') === k);
  return hit ? hit.name : raw;
}

// La formule correcte pour dire « dans/à <lieu> » : « au Vésinet », « à Chatou », « à La Garenne-Colombes », « dans les Yvelines ».
function locative(input) {
  const name = canonicalCity(input);
  if (!name) return '';
  const dept = departmentPhrase(name);
  if (dept) return dept; // « Yvelines » -> « dans les Yvelines »
  if (name.startsWith('Paris ')) return `à Paris, dans le ${name.slice(6)}`;
  if (/^Le /.test(name)) return `au ${name.slice(3)}`;
  if (/^Les /.test(name)) return `aux ${name.slice(4)}`;
  if (/^La /.test(name)) return `à ${name}`;
  return `à ${name}`;
}

// Un nom de département saisi à la place d'une ville : on garde sa formule (« dans les Yvelines »).
function departmentPhrase(input) {
  const hit = DEPARTMENTS.find(([d]) => norm(d) === norm(input));
  return hit ? hit[1] : '';
}

// Liste proposée à l'utilisateur : ordre alphabétique (accents et majuscules ignorés).
const PLACES = ALL.map((p) => ({ name: p.name, dept: p.dept })).sort((a, b) => a.name.localeCompare(b.name, 'fr', { sensitivity: 'base', ignorePunctuation: true }));

module.exports = { canonicalCity, locative, departmentPhrase, PLACES, DEPARTMENTS };
