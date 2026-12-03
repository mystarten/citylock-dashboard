// Modèles d'IA : identifiants OpenRouter, paramètres acceptés, plafonds de réponse, modèles conseillés.
// Identifiants et prix relevés dans le catalogue public d'OpenRouter le 3 décembre 2026.

// Les identifiants Claude d'OpenRouter s'écrivent avec un POINT : anthropic/claude-haiku-5.5 (et non « 5-5 »).
// On corrige automatiquement l'ancienne écriture avec tiret, y compris dans les réglages déjà enregistrés.
function normalizeModelId(id) {
  const m = String(id || '').trim();
  return m.replace(/^(anthropic\/claude-(?:haiku|sonnet|opus)-\d)-(\d)(?=$|:)/i, '$1.$2');
}

// Certains modèles refusent le paramètre « temperature » (raisonnement : GPT-5, o1/o3/o4, Claude 5).
const supportsTemperature = (model) => !/^openai\/(gpt-[5-9]|o\d)/i.test(model) && !/^anthropic\/claude-(haiku|sonnet|opus)-[5-9]/i.test(model);

// Plafond de réponse : 32 000 jetons, sauf pour les modèles qui n'en acceptent pas autant (GPT-4o : 16 384).
const maxTokensFor = (model, wanted) => (/^openai\/gpt-4o/i.test(model) ? Math.min(wanted, 16000) : wanted);

// Modèles conseillés. Coût : estimation pour un article (environ 3 000 jetons envoyés, 3 500 écrits, et de la réflexion pour les modèles qui raisonnent).
const PRESETS = [
  { id: 'anthropic/claude-haiku-5.5', label: 'Claude Haiku 5.5', tag: 'Le moins cher', cost: 'environ 0,5 centime', note: 'Rapide, très bon en français. Moins cher que tous les modèles ChatGPT.' },
  { id: 'openai/gpt-6-luna', label: 'ChatGPT 6 Luna', tag: 'ChatGPT 6, économique', cost: 'environ 0,4 à 0,5 centime', note: 'La gamme rapide de GPT-6, au même prix que Claude Haiku 5.5. Il réfléchit avant d\'écrire.' },
  { id: 'openai/gpt-6.1-terra', label: 'ChatGPT 6.1 Terra', tag: 'ChatGPT 6, milieu de gamme', cost: 'environ 2 à 4 centimes', note: 'Gamme intermédiaire de GPT-6.1, conçue pour l\'écriture courante. Plus soigné, 5 à 8 fois plus cher que Luna.' },
  { id: 'openai/gpt-4.1-mini', label: 'ChatGPT 4.1 mini', tag: 'ChatGPT, équilibré', cost: 'environ 0,7 centime', note: 'Suit bien les consignes, longueur et format fiables, sans réflexion cachée.' },
  { id: 'openai/gpt-5-mini', label: 'ChatGPT 5 mini', tag: 'ChatGPT, qualité', cost: 'environ 1 à 2 centimes', note: 'Plus soigné que le 4.1 mini, mais plus lent : il réfléchit avant d\'écrire.' },
  { id: 'openai/gpt-4o-mini', label: 'ChatGPT 4o mini', tag: 'ChatGPT, économique', cost: 'environ 0,3 centime', note: 'Très économique, mais plus ancien : à relire avec soin.' },
  { id: 'openai/gpt-5-nano', label: 'ChatGPT 5 nano', tag: 'ChatGPT, le plus petit', cost: 'environ 0,3 centime', note: 'Le moins cher des GPT-5, qualité à vérifier sur des articles longs.' },
  { id: 'anthropic/claude-sonnet-5.5', label: 'Claude Sonnet 5.5', tag: 'Qualité maximale', cost: 'environ 5 à 8 centimes', note: 'Le plus soigné, 10 à 20 fois plus cher que les autres.' },
];

module.exports = { normalizeModelId, supportsTemperature, maxTokensFor, PRESETS };
