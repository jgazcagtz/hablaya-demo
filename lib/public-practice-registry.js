// Public acquisition IDs resolve to trusted exercises; URL text is never a prompt.
const definitions = [
  ['en-grocery-a2-v1', 'en', 'A2', 'grocery-shopping', 'text', 'Buy groceries', 'Role-play a grocery shop. Ask the learner one short question about what they need. Wait for their answer; offer one useful correction or confirm it, invite an optional retry, then continue the conversation.'],
  ['en-hotel-b1-v1', 'en', 'B1', 'hotel-check-in', 'text', 'Check in at a hotel', 'Role-play a hotel reception. Ask the learner about their reservation and one realistic request, one question at a time. Wait for each answer; offer one useful correction or confirmation, invite an optional retry, then continue.'],
  ['en-pronunciation-v1', 'en', 'A2', 'pronunciation-retry', 'voice', 'Repeat a spoken sentence', 'Help the learner practise saying one short everyday sentence, then repeat it with one specific change. Ask for a spoken response, give only feedback supported by the available audio or transcript, and be explicit when pronunciation cannot be assessed. Never imply text alone is an acoustic pronunciation assessment.'],
  ['en-weekend-v1', 'en', 'A1', 'weekend-conversation', 'voice', 'Talk about your weekend', 'Ask the learner one short question about their weekend. The learner should answer, not listen to a tutor monologue. Offer one useful correction or confirmation, an optional retry, then one follow-up question.'],
  ['en-doctor-a2-v1', 'en', 'A2', 'doctor-visit', 'text', 'Describe symptoms to a doctor', 'Role-play a doctor visit. Ask the learner how they feel and one follow-up detail such as how long it has lasted or how severe it is, one question at a time. Wait for each answer; offer one useful correction or confirmation, invite an optional retry, then continue.'],
  ['en-interview-b1-v1', 'en', 'B1', 'job-interview', 'text', 'Practice a job interview', 'Role-play the first minutes of a job interview. Ask one common interview question at a time. Wait for each answer; offer one useful correction or confirmation, invite an optional retry, then ask the next question.'],
  ['es-taxi-a2-v1', 'es', 'A2', 'taxi-ride', 'text', 'Take a taxi', 'Role-play a taxi ride. Ask the learner for their destination and one follow-up detail such as the street number or how they will pay, one question at a time. Wait for each answer; offer one useful correction or confirmation, invite an optional retry, then continue the ride.'],
  ['es-market-a2-v1', 'es', 'A2', 'market-shopping', 'text', 'Shop at a market', 'Role-play buying fruit at a local market. Ask the learner what they need and how much, one question at a time. Wait for each answer; offer one useful correction or confirmation, invite an optional retry, then continue with one realistic follow-up.'],
  ['es-pronunciation-v1', 'es', 'A2', 'pronunciation-retry', 'voice', 'Repite una frase hablada', 'Help the learner practise saying one short everyday sentence in Spanish, then repeat it with one specific change. Ask for a spoken response, give only feedback supported by the available audio or transcript, and be explicit when pronunciation cannot be assessed. Never imply text alone is an acoustic pronunciation assessment.'],
  ['pt-hotel-a2-v1', 'pt', 'A2', 'hotel-checkout', 'text', 'Check out of a hotel', 'Role-play a hotel checkout. Ask the learner about their stay and one realistic request such as a late checkout or a printed receipt, one question at a time. Wait for each answer; offer one useful correction or confirmation, invite an optional retry, then continue.'],
  ['fr-pharmacy-a2-v1', 'fr', 'A2', 'pharmacy-visit', 'text', 'Visit a pharmacy', 'Role-play a pharmacy counter. Ask the learner what they need and one clarifying detail such as their symptoms or a preferred brand, one question at a time. Wait for each answer; offer one useful correction or confirmation, invite an optional retry, then continue.'],
  ['it-trattoria-b1-v1', 'it', 'B1', 'restaurant-recommendation', 'text', 'Order at a trattoria', 'Role-play dining at a trattoria. Ask the learner for their order and one preference such as sparkling or still water, one question at a time. Wait for each answer; offer one useful correction or confirmation, invite an optional retry, then continue with one realistic follow-up.'],
  ['de-directions-a2-v1', 'de', 'A2', 'asking-directions', 'text', 'Ask for directions', 'Role-play a passer-by helping with directions. The learner asks; you answer with one short step at a time and check understanding before the next step. Offer one useful correction or confirmation of their question, invite an optional retry, then continue the exchange.'],
  ['ja-station-a2-v1', 'ja', 'A2', 'train-station', 'text', 'Buy a train ticket', 'Role-play a ticket counter. Ask the learner for their destination, then one detail such as departure time or seat preference, one question at a time. Wait for each answer; offer one useful correction or confirmation, invite an optional retry, then continue.'],
  ['zh-teahouse-a2-v1', 'zh', 'A2', 'teahouse-order', 'text', 'Order at a teahouse', 'Role-play ordering tea. Ask the learner which tea they want and one preference such as hot or iced, one question at a time. Wait for each answer; offer one useful correction or confirmation, invite an optional retry, then continue with one realistic follow-up.'],
  ['ru-metro-b1-v1', 'ru', 'B1', 'metro-navigation', 'text', 'Navigate the metro', 'Role-play a local helping with the metro. The learner asks how to reach a station; answer with one short step at a time and check understanding. Offer one useful correction or confirmation of their question, invite an optional retry, then continue.'],
  ['fr-cafe-v1', 'fr', 'A1', 'cafe-order', 'voice', 'Order at a café', 'Role-play ordering a drink at a French café. Use an appropriate polite register and one question at a time. Invite the learner to answer, give one useful correction or confirmation, invite an optional retry, and continue with one realistic follow-up.'],
  ['ko-restaurant-v1', 'ko', 'A1', 'restaurant-order', 'voice', 'Order at a restaurant', 'Role-play ordering food at a Korean restaurant. Use everyday polite Korean appropriate to the learner’s actual level. Ask one short question, wait for the learner, offer one useful correction or confirmation, invite an optional retry, then continue.'],
];

const registry = Object.freeze(Object.fromEntries(definitions.map(([id, targetLanguage, suggestedLevel, scenarioId, defaultMode, scenario, promptText]) => [id, Object.freeze({
  id, version: 1, targetLanguage, targets: Object.freeze([targetLanguage]), suggestedLevel,
  scenarioId, scenario, defaultMode, promptText,
  // Voice-default exercises are conversations first; only the pronunciation
  // scenario is a spoken drill. Derived from scenarioId so flipping a
  // conversation scenario's defaultMode to voice keeps its roleplay mission.
  exerciseKind: scenarioId === 'pronunciation-retry' ? 'pronunciation' : 'conversation',
  voiceMode: scenarioId === 'pronunciation-retry' ? 'repair_replay' : 'roleplay_quest',
})])));

export const PUBLIC_PRACTICE_IDS = Object.freeze(Object.keys(registry));
export function getPublicPracticeIntent(id) {
  return typeof id === 'string' && Object.hasOwn(registry, id) ? registry[id] : null;
}

export function publicPracticePrompt(id, targetLanguage, surface) {
  const intent = getPublicPracticeIntent(id);
  if (!intent || !intent.targets.includes(targetLanguage)) return null;
  const isPronunciation = intent.exerciseKind === 'pronunciation';
  const textRehearsal = isPronunciation && intent.defaultMode === 'voice' && surface === 'text';
  return {
    id: `public-${intent.id}`, originPracticeId: intent.id, category: 'public_practice',
    skill: textRehearsal ? 'writing' : isPronunciation ? 'pronunciation' : 'conversation',
    promptText: textRehearsal
      ? 'This is text rehearsal, not pronunciation assessment. Help the learner write one short everyday sentence. Give one useful wording correction or confirmation, invite an optional retry, and continue. Do not score or infer acoustic pronunciation from text.'
      : intent.promptText, topic: intent.scenario, starterTurns: [],
    completionGoal: 'Respond, consider feedback, optionally retry, and continue.',
    recommendedMode: surface === 'text' || surface === 'voice' ? surface : intent.defaultMode, voiceMode: intent.voiceMode,
    completionRule: { kind: 'accepted_turns', minTurns: 2, requiredSurface: intent.defaultMode === 'voice' && !textRehearsal ? 'voice' : 'any' },
  };
}
