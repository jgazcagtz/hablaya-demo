function scenario(en, es) {
  return Object.freeze({ en: Object.freeze(en), es: Object.freeze(es) });
}

// [setting, participants, goal, complication, outcome]. Each chapter uses a
// concrete social action so readings, listenings, and practice share a purpose.
export const TOPIC_SCENARIOS = Object.freeze({
  'a0-sounds-script': scenario(
    ['a community language class', 'Elena and her tutor', 'spell a name for a badge', 'two letters sound similar', 'the badge is corrected before class starts'],
    ['una clase comunitaria de idiomas', 'Elena y su tutora', 'deletrear un nombre para una credencial', 'dos letras suenan parecidas', 'corrigen la credencial antes de empezar la clase'],
  ),
  'a0-greetings': scenario(
    ['a neighborhood welcome event', 'Amir and the host', 'greet another person and exchange names', 'they are unsure which greeting fits the time', 'they choose a friendly greeting and continue talking'],
    ['un encuentro de bienvenida del barrio', 'Amir y la anfitriona', 'saludar a otra persona e intercambiar nombres', 'no saben qué saludo corresponde a la hora', 'eligen un saludo amable y siguen conversando'],
  ),
  'a0-survival-phrases': scenario(
    ['a busy transit information desk', 'Noor and an attendant', 'understand a platform announcement', 'the message is too fast', 'the attendant repeats the key words slowly'],
    ['una ventanilla de transporte concurrida', 'Noor y un empleado', 'entender un anuncio sobre un andén', 'el mensaje es demasiado rápido', 'el empleado repite despacio las palabras clave'],
  ),
  'a0-numbers-time': scenario(
    ['a clinic reception desk', 'Leo and the receptionist', 'confirm an appointment time', 'thirteen and thirty are confused', 'they repeat the number and write the correct time'],
    ['la recepción de una clínica', 'Leo y la recepcionista', 'confirmar la hora de una cita', 'confunden trece y treinta', 'repiten el número y anotan la hora correcta'],
  ),
  'a0-cafe-basics': scenario(
    ['a small railway café', 'Mei and a server', 'order a drink and pay', 'the sugar choice is misunderstood', 'the server confirms the order and total'],
    ['una cafetería pequeña de la estación', 'Mei y un camarero', 'pedir una bebida y pagar', 'hay un malentendido con el azúcar', 'el camarero confirma el pedido y el total'],
  ),
  'a0-directions-help': scenario(
    ['a metro entrance near a hospital', 'Sara and a local resident', 'find the hospital entrance', 'left and right are missed in the noise', 'the resident repeats the route and points to a map'],
    ['una entrada del metro cerca de un hospital', 'Sara y una vecina', 'encontrar la entrada del hospital', 'no se oyen izquierda y derecha por el ruido', 'la vecina repite la ruta y señala un mapa'],
  ),
  'a1-self-family': scenario(
    ['a first-day team lunch', 'Daniel and a new colleague', 'introduce family members and talk about hometowns', 'one family relationship needs clarification', 'they ask a simple follow-up and understand each other'],
    ['un almuerzo del primer día de trabajo', 'Daniel y una compañera nueva', 'presentar a familiares y hablar de lugares de origen', 'una relación familiar necesita aclaración', 'hacen una pregunta sencilla y se entienden'],
  ),
  'a1-routines': scenario(
    ['a shared apartment kitchen', 'Priya and her roommate', 'coordinate morning routines', 'both need the bathroom at the same time', 'they compare schedules and agree on an order'],
    ['la cocina de un piso compartido', 'Priya y su compañera de piso', 'coordinar las rutinas de la mañana', 'las dos necesitan el baño a la misma hora', 'comparan horarios y acuerdan un orden'],
  ),
  'a1-shopping-food': scenario(
    ['a weekend food market', 'Tom and a market seller', 'buy ingredients for dinner', 'the quantity and price are unclear', 'they confirm the weight, total, and payment method'],
    ['un mercado de fin de semana', 'Tom y una vendedora', 'comprar ingredientes para la cena', 'la cantidad y el precio no están claros', 'confirman el peso, el total y la forma de pago'],
  ),
  'a1-travel-basics': scenario(
    ['a train station and nearby hotel', 'Lucía and a booking agent', 'check a ticket and room reservation', 'the arrival time changed', 'the agent updates the reservation and explains the route'],
    ['una estación de tren y un hotel cercano', 'Lucía y un agente de reservas', 'revisar un billete y una reserva de habitación', 'cambió la hora de llegada', 'el agente actualiza la reserva y explica la ruta'],
  ),
  'a1-city-home': scenario(
    ['a new neighborhood', 'Omar and his neighbor', 'describe an apartment and nearby services', 'the pharmacy is difficult to locate', 'the neighbor uses landmarks to make the route clear'],
    ['un barrio nuevo', 'Omar y su vecina', 'describir un piso y los servicios cercanos', 'es difícil localizar la farmacia', 'la vecina usa puntos de referencia para aclarar la ruta'],
  ),
  'a1-simple-plans': scenario(
    ['a group chat about the weekend', 'Nina and two friends', 'choose a time to meet', 'one friend is not available on Saturday', 'they suggest Sunday and confirm the plan'],
    ['un chat de grupo sobre el fin de semana', 'Nina y dos amistades', 'elegir una hora para quedar', 'una persona no está disponible el sábado', 'proponen el domingo y confirman el plan'],
  ),
  'a2-errands-services': scenario(
    ['a post office service counter', 'Mateo and a clerk', 'send a package and complete a form', 'one address line is incomplete', 'they correct the form and arrange collection'],
    ['la ventanilla de una oficina de correos', 'Mateo y una empleada', 'enviar un paquete y completar un formulario', 'falta una parte de la dirección', 'corrigen el formulario y organizan la recogida'],
  ),
  'a2-work-school-basics': scenario(
    ['an evening course office', 'Aisha and her instructor', 'reschedule an assignment and meeting', 'two deadlines overlap', 'they agree on a realistic submission plan'],
    ['la oficina de un curso nocturno', 'Aisha y su profesor', 'reprogramar una tarea y una reunión', 'coinciden dos fechas límite', 'acuerdan un plan de entrega realista'],
  ),
  'a2-health': scenario(
    ['a community health clinic', 'Ben and a nurse', 'describe symptoms and request advice', 'an allergy affects the usual treatment', 'the nurse confirms a safe next step'],
    ['un centro de salud comunitario', 'Ben y una enfermera', 'describir síntomas y pedir consejo', 'una alergia afecta el tratamiento habitual', 'la enfermera confirma un siguiente paso seguro'],
  ),
  'a2-travel-problems': scenario(
    ['an airport help desk', 'Sofía and an airline agent', 'solve a missed connection and lost bag', 'the replacement flight leaves from another terminal', 'they document the bag and confirm the new route'],
    ['un mostrador de ayuda del aeropuerto', 'Sofía y un agente de la aerolínea', 'resolver una conexión perdida y una maleta extraviada', 'el vuelo alternativo sale de otra terminal', 'registran la maleta y confirman la nueva ruta'],
  ),
  'a2-past-stories': scenario(
    ['a family dinner', 'Hugo and his cousins', 'tell the story of an unexpected journey', 'the sequence becomes confusing', 'he adds time markers and reaches a clear ending'],
    ['una cena familiar', 'Hugo y sus primos', 'contar la historia de un viaje inesperado', 'la secuencia resulta confusa', 'añade marcadores temporales y llega a un final claro'],
  ),
  'a2-opinions': scenario(
    ['a community film club', 'Irene and another member', 'compare two films and choose one', 'they value different qualities', 'they explain their reasons and accept a compromise'],
    ['un cineclub comunitario', 'Irene y otro miembro', 'comparar dos películas y elegir una', 'valoran cualidades diferentes', 'explican sus razones y llegan a un acuerdo'],
  ),
  'b1-narratives': scenario(
    ['a local history podcast', 'Jamal and the presenter', 'reconstruct a career turning point', 'background events interrupt the timeline', 'the speaker signals the sequence and connects it to the outcome'],
    ['un pódcast de historia local', 'Jamal y la presentadora', 'reconstruir un punto de inflexión profesional', 'los antecedentes interrumpen la cronología', 'marca la secuencia y la conecta con el resultado'],
  ),
  'b1-problem-solving': scenario(
    ['a volunteer project meeting', 'Rosa and her team', 'restore a delayed community event', 'time, budget, and staffing are limited', 'they rank options and assign a practical next step'],
    ['una reunión sobre un proyecto de voluntariado', 'Rosa y su equipo', 'retomar un evento comunitario retrasado', 'el tiempo, el presupuesto y el personal son limitados', 'ordenan las opciones y asignan responsables para el siguiente paso'],
  ),
  'b1-media-news': scenario(
    ['a newsroom fact-check briefing', 'Ethan and an editor', 'verify a viral local claim', 'the headline omits the original context', 'they compare sources and publish a qualified correction'],
    ['una reunión de verificación de datos en una redacción', 'Ethan y una editora', 'verificar una afirmación local viral', 'el titular omite el contexto original', 'comparan fuentes y publican una corrección matizada'],
  ),
  'b1-culture': scenario(
    ['an intercultural dinner invitation', 'Mina and her host family', 'understand expectations around arrival and food', 'a polite gesture has a different meaning', 'they ask openly and avoid a social misunderstanding'],
    ['una invitación a una cena intercultural', 'Mina y su familia anfitriona', 'entender las expectativas sobre la llegada y la comida', 'un gesto cortés tiene otro significado', 'preguntan con franqueza y evitan un malentendido social'],
  ),
  'b1-work-meetings': scenario(
    ['a hybrid project meeting', 'Carlos and a distributed team', 'turn an agenda into assigned actions', 'two responsibilities remain ambiguous', 'they clarify ownership, deadlines, and follow-up'],
    ['una reunión híbrida de proyecto', 'Carlos y un equipo distribuido', 'convertir el orden del día en acciones asignadas', 'dos responsabilidades siguen ambiguas', 'aclaran responsables, fechas y seguimiento'],
  ),
  'b1-reasons-arguments': scenario(
    ['a public library forum', 'Grace and other residents', 'argue for longer weekend hours', 'another speaker raises a cost objection', 'she acknowledges it and supports a balanced proposal'],
    ['un foro de una biblioteca pública', 'Grace y otros residentes', 'defender un horario más amplio el fin de semana', 'otra persona plantea una objeción de coste', 'la reconoce y apoya una propuesta equilibrada'],
  ),
  'b2-debate': scenario(
    ['a town-hall debate', 'Yuki and two panelists', 'evaluate a car-free city-center proposal', 'strong evidence supports competing priorities', 'the panel qualifies its claims and identifies trade-offs'],
    ['un debate municipal', 'Yuki y dos panelistas', 'evaluar una propuesta de centro urbano sin coches', 'hay pruebas sólidas que respaldan prioridades contrapuestas', 'el panel matiza sus afirmaciones e identifica contrapartidas'],
  ),
  'b2-negotiation': scenario(
    ['a supplier contract call', 'Marta and a vendor', 'agree on price, timing, and service levels', 'the fastest option exceeds the budget', 'they exchange concessions and record a workable agreement'],
    ['una llamada para negociar con un proveedor', 'Marta y un proveedor', 'acordar precio, plazos y niveles de servicio', 'la opción más rápida supera el presupuesto', 'hacen concesiones mutuas y registran un acuerdo viable'],
  ),
  'b2-professional-fluency': scenario(
    ['a quarterly project review', 'Sam and key stakeholders', 'explain progress and reset scope', 'one metric hides a delivery risk', 'the group aligns accountability with measurable outcomes'],
    ['una revisión trimestral de proyecto', 'Sam y las partes interesadas', 'explicar el progreso y reajustar el alcance', 'una métrica oculta un riesgo de entrega', 'el grupo alinea la responsabilidad con resultados medibles'],
  ),
  'b2-idioms-register': scenario(
    ['an international networking reception', 'Leila and a new client', 'build rapport without sounding forced', 'an idiom is interpreted literally', 'she reformulates it and shifts to a neutral register'],
    ['una recepción profesional internacional', 'Leila y un cliente nuevo', 'crear confianza sin sonar forzada', 'se interpreta literalmente un modismo', 'lo reformula y cambia a un registro neutro'],
  ),
  'b2-presentations': scenario(
    ['a product demonstration', 'Noah and a mixed audience', 'present a recommendation clearly', 'a dense slide obscures the main takeaway', 'he reorganizes the message and handles questions'],
    ['una demostración de producto', 'Noah y un público diverso', 'presentar una recomendación con claridad', 'una diapositiva densa oculta la idea principal', 'reorganiza el mensaje y responde preguntas'],
  ),
  'b2-complex-grammar': scenario(
    ['a contingency-planning workshop', 'Ana and an operations team', 'compare hypothetical responses to a disruption', 'conditions and consequences are being confused', 'they reformulate each option and choose a robust plan'],
    ['un taller de planificación de contingencias', 'Ana y un equipo de operaciones', 'comparar respuestas hipotéticas ante una interrupción', 'se confunden las condiciones y las consecuencias', 'reformulan cada opción y eligen un plan sólido'],
  ),
  'c1-register-shifts': scenario(
    ['an international project escalation', 'David and a senior partner', 'raise a serious concern diplomatically', 'a direct draft threatens the working relationship', 'he adjusts distance, tact, and accountability'],
    ['una reunión urgente sobre un proyecto internacional', 'David y una socia sénior', 'plantear diplomáticamente una preocupación seria', 'un borrador directo amenaza la relación laboral', 'ajusta la distancia, el tacto y la responsabilidad'],
  ),
  'c1-persuasive-writing': scenario(
    ['a civic policy newsletter', 'Fatima and an editorial board', 'persuade readers to support a housing proposal', 'the first draft relies on assertion rather than evidence', 'she strengthens the thesis, rebuttal, and call to action'],
    ['un boletín de política ciudadana', 'Fatima y un consejo editorial', 'persuadir al público para apoyar una propuesta de vivienda', 'el primer borrador se basa en afirmaciones sin pruebas', 'refuerza la tesis, la refutación y la llamada a la acción'],
  ),
  'c1-academic-professional': scenario(
    ['a research briefing for executives', 'Kenji and a leadership team', 'translate a technical study into a decision', 'the methodology and limitations are being overlooked', 'he synthesizes findings without overstating certainty'],
    ['una presentación de investigación para directivos', 'Kenji y un equipo de liderazgo', 'traducir un estudio técnico en una decisión', 'se pasan por alto la metodología y las limitaciones', 'sintetiza los hallazgos sin exagerar la certeza'],
  ),
  'c1-humor': scenario(
    ['a multicultural comedy workshop', 'Bea and several performers', 'adapt a humorous story for a new audience', 'the original irony sounds insulting', 'they preserve the comic turn while respecting boundaries'],
    ['un taller de comedia multicultural', 'Bea y varias intérpretes', 'adaptar una historia humorística para otro público', 'la ironía original suena ofensiva', 'conservan el giro cómico respetando los límites'],
  ),
  'c1-implicit-meaning': scenario(
    ['a sensitive partnership email exchange', 'Owen and a collaborator', 'interpret hesitation and respond tactfully', 'the refusal is expressed only through hints', 'he acknowledges the subtext and offers an alternative'],
    ['un intercambio delicado de correos entre socios', 'Owen y una colaboradora', 'interpretar la vacilación y responder con tacto', 'el rechazo solo se expresa mediante insinuaciones', 'reconoce el subtexto y ofrece una alternativa'],
  ),
  'c1-high-stakes-speaking': scenario(
    ['a difficult performance-review conversation', 'Valeria and a team lead', 'address missed commitments without escalation', 'both speakers feel blamed', 'they acknowledge impact, set boundaries, and agree on follow-through'],
    ['una conversación difícil de evaluación profesional', 'Valeria y un responsable de equipo', 'abordar compromisos incumplidos sin agravar el conflicto', 'ambas personas se sienten culpadas', 'reconocen el impacto, fijan límites y acuerdan el seguimiento'],
  ),
  'c2-native-like-nuance': scenario(
    ['an editorial style meeting', 'Theo and two senior editors', 'choose among near-synonyms for a delicate profile', 'each option carries a different undertone', 'they select wording that preserves precision and voice'],
    ['una reunión de estilo editorial', 'Theo y dos editoras sénior', 'elegir entre casi sinónimos para un perfil delicado', 'cada opción tiene un matiz distinto', 'seleccionan una formulación que conserva precisión y voz'],
  ),
  'c2-rhetoric': scenario(
    ['a policy keynote rehearsal', 'Amara and a speech coach', 'reshape a technical argument for public impact', 'the evidence is sound but the cadence is flat', 'they use framing, parallelism, and restraint to improve credibility'],
    ['un ensayo de un discurso de política pública', 'Amara y un asesor de discursos', 'reformular un argumento técnico para lograr impacto público', 'las pruebas son sólidas pero la cadencia resulta plana', 'usan encuadre, paralelismo y contención para mejorar la credibilidad'],
  ),
  'c2-specialized-domains': scenario(
    ['a medical-technology advisory panel', 'Ravi and domain specialists', 'explain a technical risk to non-specialists', 'key terms carry different operational definitions', 'the panel preserves accuracy while making the decision intelligible'],
    ['un panel asesor de tecnología médica', 'Ravi y especialistas del sector', 'explicar un riesgo técnico a personas no especialistas', 'los términos clave tienen definiciones operativas distintas', 'el panel conserva la precisión y hace comprensible la decisión'],
  ),
  'c2-dialect-variation': scenario(
    ['a national radio documentary', 'Inés and speakers from several regions', 'represent language variation fairly', 'one regionalism is stigmatized by a guest', 'she separates intelligibility from prestige and supports respectful accommodation'],
    ['un documental de radio nacional', 'Inés y hablantes de varias regiones', 'representar con justicia la variación lingüística', 'una persona estigmatiza un regionalismo', 'separa la inteligibilidad del prestigio y promueve una adaptación mutua y respetuosa'],
  ),
  'c2-translation-editing': scenario(
    ['a localization quality review', 'Marcus and a bilingual editor', 'adapt a public-safety message for another culture', 'literal equivalence changes tone and urgency', 'they preserve intent through a documented editorial choice'],
    ['una revisión de calidad de localización', 'Marcus y una editora bilingüe', 'adaptar un mensaje de seguridad pública a otra cultura', 'la equivalencia literal cambia el tono y la urgencia', 'conservan la intención mediante una decisión editorial documentada'],
  ),
  'c2-expert-improvisation': scenario(
    ['a live crisis interview', 'Salma and an investigative host', 'answer an unexpected challenge with precision', 'new evidence changes the premise mid-conversation', 'she reformulates, hedges appropriately, and returns to the central issue'],
    ['una entrevista en directo durante una crisis', 'Salma y un presentador de investigación', 'responder con precisión a un desafío inesperado', 'nuevas pruebas cambian la premisa a mitad de la conversación', 'reformula, matiza de forma adecuada y vuelve al asunto central'],
  ),
});

export const LEVEL_FUNCTIONS = Object.freeze({
  A0: Object.freeze([
    ['here', 'aquí'], ['there', 'allí'], ['this one', 'este'], ['that one', 'ese'],
    ['I need', 'necesito'], ['I want', 'quiero'], ['can you repeat?', '¿puede repetir?'],
    ['more slowly, please', 'más despacio, por favor'], ['where is it?', '¿dónde está?'],
    ['how much is it?', '¿cuánto cuesta?'], ['yes, please', 'sí, por favor'],
    ['no, thank you', 'no, gracias'],
  ]),
  A1: Object.freeze([
    ['usually', 'normalmente'], ['sometimes', 'a veces'], ['before', 'antes'],
    ['after', 'después'], ['with', 'con'], ['without', 'sin'], ['can I...?', '¿puedo...?'],
    ['I like', 'me gusta'], ['I do not like', 'no me gusta'], ['what about...?', '¿qué tal...?'],
    ['that works for me', 'me viene bien'], ['see you then', 'nos vemos entonces'],
  ]),
  A2: Object.freeze([
    ['first', 'primero'], ['then', 'después'], ['because', 'porque'],
    ['however', 'sin embargo'], ['could you...?', '¿podría...?'], ['I had to', 'tuve que'],
    ['I would prefer', 'preferiría'], ['the problem is', 'el problema es'],
    ['what happened?', '¿qué pasó?'], ['another option', 'otra opción'],
    ['I agree', 'estoy de acuerdo'], ['I disagree', 'no estoy de acuerdo'],
  ]),
  B1: Object.freeze([
    ['from my perspective', 'desde mi perspectiva'], ['the main reason', 'la razón principal'],
    ['for example', 'por ejemplo'], ['as a result', 'como resultado'],
    ['a practical solution', 'una solución práctica'], ['I need to clarify', 'necesito aclarar'],
    ['the next step', 'el siguiente paso'], ['although', 'aunque'],
    ['on balance', 'en conjunto'], ['to sum up', 'para resumir'],
  ]),
  B2: Object.freeze([
    ['the available evidence', 'las pruebas disponibles'], ['a reasonable objection', 'una objeción razonable'],
    ['a significant trade-off', 'una contrapartida importante'], ['to qualify the claim', 'matizar la afirmación'],
    ['on the one hand', 'por un lado'], ['on the other hand', 'por otro lado'],
    ['a workable compromise', 'un acuerdo viable'], ['the intended audience', 'el público previsto'],
    ['in practical terms', 'en términos prácticos'], ['a balanced conclusion', 'una conclusión equilibrada'],
  ]),
  C1: Object.freeze([
    ['the underlying assumption', 'el supuesto subyacente'], ['a nuanced implication', 'una implicación matizada'],
    ['with appropriate register', 'con el registro adecuado'], ['without overstating the case', 'sin exagerar el argumento'],
    ['to reframe the issue', 'replantear el asunto'], ['a defensible interpretation', 'una interpretación defendible'],
    ['to acknowledge uncertainty', 'reconocer la incertidumbre'], ['a tactful response', 'una respuesta diplomática'],
    ['the broader context', 'el contexto más amplio'], ['a qualified recommendation', 'una recomendación matizada'],
    ['to synthesize the findings', 'sintetizar los hallazgos'], ['to preserve nuance', 'conservar el matiz'],
  ]),
  C2: Object.freeze([
    ['a subtle distinction', 'una distinción sutil'], ['a marked formulation', 'una formulación marcada'],
    ['the rhetorical effect', 'el efecto retórico'], ['a domain-specific caveat', 'una salvedad específica del ámbito'],
    ['to negotiate meaning', 'negociar el significado'], ['to preserve authorial voice', 'conservar la voz del autor'],
    ['an implicit stance', 'una postura implícita'], ['a culturally situated reading', 'una lectura culturalmente situada'],
    ['to reformulate spontaneously', 'reformular de manera espontánea'], ['a finely calibrated response', 'una respuesta cuidadosamente calibrada'],
    ['the discourse-level consequence', 'la consecuencia discursiva'], ['without flattening variation', 'sin borrar la variación'],
  ]),
});
