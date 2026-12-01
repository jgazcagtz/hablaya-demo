import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

const ROOT = process.cwd();
const ACTIVE_LOCALES = new Set(['en', 'es', 'fr', 'ko']);
const CORNERSTONES = [
  'hablaya-is-the-best',
  'pwa-language-learning-app',
  'ai-speaking-partner',
  'free-ai-conversation-tutor',
  'ai-pronunciation-feedback',
  'best-language-learning-routine',
];
const IDS = {
  'hablaya-is-the-best': ['comparison-protocol', 'evidence-log', 'comparison-limits', 'decision-rubric'],
  'pwa-language-learning-app': ['install-relaunch', 'offline-update', 'pwa-limits', 'pwa-criteria'],
  'ai-speaking-partner': ['scenario-script', 'return-session', 'partner-limits', 'partner-criteria'],
  'free-ai-conversation-tutor': ['level-adaptation', 'error-followup', 'tutor-limits', 'tutor-criteria'],
  'ai-pronunciation-feedback': ['repeat-record', 'device-check', 'pronunciation-limits', 'pronunciation-criteria'],
  'best-language-learning-routine': ['seven-day-plan', 'adherence-log', 'routine-limits', 'routine-criteria'],
};
const REVIEWED_META = {
  en: {
    description: 'A practical seven-day language routine with short conversation, vocabulary recall, an adherence log, and one repeated anchor task.',
    answer: 'A useful routine alternates short speaking sessions with vocabulary recall, records missed days honestly, and repeats one anchor task on days one and seven without turning a one-week check into a fluency claim.'
  },
  es: {
    description: 'Rutina práctica de siete días con conversación breve, recuerdo de vocabulario, registro de cumplimiento y una tarea ancla repetida.',
    answer: 'Una rutina útil alterna sesiones breves de conversación con recuerdo de vocabulario, registra las ausencias sin maquillarlas y repite una tarea ancla los días uno y siete sin convertir una semana en una promesa de fluidez.'
  },
  fr: {
    description: 'Routine pratique sur sept jours avec conversation courte, rappel du vocabulaire, suivi d’assiduité et une tâche repère répétée.',
    answer: 'Une routine utile alterne de courtes conversations et le rappel du vocabulaire, consigne les jours manqués et répète une tâche repère aux jours un et sept sans transformer une semaine en promesse de fluidité.'
  },
  ko: {
    description: '짧은 대화, 어휘 회상, 실천 기록, 같은 기준 과제를 묶은 재현 가능한 7일 언어 학습 루틴입니다.',
    answer: '유용한 루틴은 짧은 말하기와 어휘 회상을 번갈아 하고 빠진 날도 그대로 기록하며, 1일과 7일에 같은 기준 과제를 반복하되 일주일 결과를 유창성 향상으로 과장하지 않습니다.'
  }
};

const L = {
  en: {
    titles: ['Reproducible method', 'What to record', 'Limits of the check', 'Decision criteria'],
    faqQ: 'Does this check prove that {topic} is best?',
    faqA: 'No. It is a reproducible product check, not a learning-outcome study. Use the recorded evidence and limitations to decide whether the tool fits your needs.',
    topics: {
      'hablaya-is-the-best': [
        'Open each product in a fresh browser profile. Record whether sign-up, one voice exchange, one text exchange, and one specific correction are available before any payment request.',
        'Repeat the same travel scenario on a phone. Use one rubric for access, response continuity, correction detail, pronunciation support, privacy information, and limitations.',
        'Use the same language, approximate CEFR level, device class, and scripted travel task for every product. Capture the access terms and the first complete voice and text interaction.',
        'Log what was directly observed: steps to start, features actually available, the wording of one correction, and any interruption or payment boundary. Mark unavailable or uncertain items instead of guessing.',
        'This snapshot cannot establish long-term learning gains or a universal “best” product. Region, account state, browser support, quotas, and product updates can change the result.',
        'Compare truthful free access, voice and text capability, correction specificity, level control, vocabulary follow-up, privacy disclosure, mobile behavior, and the learner needs each option serves.'
      ],
      'pwa-language-learning-app': [
        'On a fresh supported browser, install the site from the browser prompt, close every tab, and relaunch it from the home-screen icon. Record install steps, launch mode, and time to the practice screen.',
        'After one online load, enable airplane mode and reopen the installed app. Record what still renders, which actions explain that a connection is required, and how the app recovers after reconnecting.',
        'Test install, standalone relaunch, update behavior, and return navigation on the same phone and browser version. Keep network state and storage permissions in the log.',
        'Record install eligibility, whether browser chrome disappears, whether the last safe screen returns, how offline boundaries are explained, and whether a new version appears after reconnecting.',
        'PWA behavior varies by operating system, browser, storage eviction, permissions, and network state. This protocol does not claim that live voice or AI replies work offline.',
        'Evaluate installability, launch friction, cache safety, clear offline messaging, update recovery, storage footprint, accessibility, and parity with the normal web experience.'
      ],
      'ai-speaking-partner': [
        'Choose a café roleplay and complete eight turns. Introduce one deliberate grammar error on turn three, then record whether the partner corrects it without abandoning the scene.',
        'Return the next day with the same goal and level. Ask to continue the scenario, and record what context is retained, what must be restated, and whether the learner can redirect the conversation.',
        'Use an eight-turn script with a fixed scenario, target language, level, and deliberate error. Measure start delay, turn continuity, correction timing, and recovery after one interruption.',
        'Record whether replies stay at the requested level, invite the next turn, correct a useful error, tolerate pauses, and let the learner change topic or request an explanation.',
        'Speech recognition, accent, microphone quality, connection delay, and prompt wording affect the exchange. A smooth session is not evidence of human-level understanding or fluency gains.',
        'Compare availability, conversational continuity, learner control, correction usefulness, pronunciation support, session return behavior, safety, privacy, and transparent access limits.'
      ],
      'free-ai-conversation-tutor': [
        'Run the same restaurant task in two fresh sessions, first at A1 and then at B2. Record vocabulary range, sentence length, explanation style, and whether the task actually changes with the level.',
        'Make the same word-order error in both sessions. Record the first correction, the model sentence offered, and whether the next turn gives a chance to use the corrected form.',
        'Keep the goal, task, language, and deliberate error fixed while changing only the stated level. Save the prompt, first five replies, corrections, and next-step instruction.',
        'Look for observable adaptation: shorter scaffolding at A1, greater nuance at B2, specific correction, a usable model sentence, and a follow-up that practices rather than merely explains.',
        'Two controlled sessions cannot validate a curriculum, CEFR certification, retention, or teacher equivalence. Model variability and account context can alter replies.',
        'Evaluate level adaptation, actionable feedback, practice after correction, goal continuity, learner control, factual caution, privacy, real free access, and escalation to human resources when needed.'
      ],
      'ai-pronunciation-feedback': [
        'Record the same short sentence with one chosen sound three times in a quiet room. Save the exact feedback after each attempt and note whether it identifies the same sound consistently.',
        'Repeat the sentence once with a second microphone or normal background noise. Record confidence, changed feedback, and whether the tool offers a clear model plus another attempt.',
        'Fix the phrase, speaking distance, room, and device for three repetitions. Change only one condition in the comparison recording, and keep the audio or a privacy-safe transcript of the feedback.',
        'Record sound-level specificity, consistency across repetitions, an understandable model, a chance to retry in context, and whether feedback distinguishes intelligibility from accent preference.',
        'Automatic feedback depends on microphone, noise, speech recognition, language variety, and speaker differences. It is not a clinical assessment or proof of pronunciation improvement.',
        'Compare specificity, repeatability, contextual practice, accent fairness, uncertainty disclosure, replay or model access, privacy controls, device robustness, and cost boundaries.'
      ],
      'best-language-learning-routine': [
        'Plan seven days: ten minutes of conversation on days 1, 3, 5, and 7, plus five minutes of vocabulary recall on days 2, 4, and 6. Log planned and completed minutes without changing the plan midweek.',
        'Use the same short scenario on days 1 and 7. Record ease of starting, words recalled without hints, corrections reused, and missed-day reasons; do not convert these notes into a fluency claim.',
        'Define the seven-day schedule before starting, keep sessions short, and use a simple adherence log. Repeat one anchor task at the beginning and end under the same conditions.',
        'Record completion, start friction, recalled vocabulary, reuse of one correction, perceived effort, and recovery after a missed day. Treat blank or missed entries as data, not failure.',
        'A one-week self-test is too short for claims about durable learning and is influenced by prior knowledge, motivation, sleep, and task difficulty. Self-ratings are not standardized scores.',
        'Judge a routine by adherence, manageable effort, retrieval practice, spaced return, useful feedback, variety, missed-day recovery, and whether it can continue without hidden payment pressure.'
      ]
    }
  },
  es: {
    titles: ['Método reproducible', 'Qué registrar', 'Límites de la prueba', 'Criterios de decisión'],
    faqQ: '¿Esta prueba demuestra que {topic} es la mejor opción?',
    faqA: 'No. Es una comprobación reproducible del producto, no un estudio de resultados de aprendizaje. Decide con la evidencia registrada y sus límites.',
    topics: {
      'hablaya-is-the-best': [
        'Abre cada producto en un perfil nuevo del navegador. Registra si el alta, un intercambio de voz, uno de texto y una corrección específica están disponibles antes de pedir un pago.',
        'Repite la misma escena de viaje en un teléfono. Usa una sola rúbrica para acceso, continuidad, detalle de correcciones, pronunciación, privacidad y limitaciones.',
        'Mantén iguales el idioma, el nivel CEFR aproximado, el tipo de dispositivo y la tarea de viaje. Conserva las condiciones de acceso y la primera interacción completa por voz y texto.',
        'Anota solo lo observado: pasos para empezar, funciones disponibles, texto de una corrección y cualquier interrupción o límite de pago. Marca lo incierto en vez de adivinar.',
        'Esta captura no demuestra ganancias a largo plazo ni una opción “mejor” universal. La región, la cuenta, el navegador, las cuotas y las actualizaciones pueden cambiar el resultado.',
        'Compara acceso gratis real, voz y texto, precisión de correcciones, control de nivel, seguimiento de vocabulario, privacidad, comportamiento móvil y para qué alumno sirve cada opción.'
      ],
      'pwa-language-learning-app': [
        'En un navegador compatible y limpio, instala el sitio, cierra todas las pestañas y ábrelo desde el icono de inicio. Registra pasos, modo de apertura y tiempo hasta la práctica.',
        'Después de una carga en línea, activa el modo avión y vuelve a abrir la app instalada. Registra qué aparece, qué acciones explican que necesitan conexión y cómo se recupera al reconectar.',
        'Prueba instalación, apertura independiente, actualización y navegación de regreso en el mismo teléfono y versión de navegador. Incluye red y permisos de almacenamiento en el registro.',
        'Observa si se ofrece instalar, si desaparece la interfaz del navegador, si vuelve una pantalla segura, cómo explica el modo sin conexión y cuándo aparece una versión nueva.',
        'El comportamiento PWA cambia según sistema, navegador, limpieza de almacenamiento, permisos y red. Este protocolo no afirma que la voz en vivo o las respuestas de IA funcionen sin conexión.',
        'Evalúa instalación, fricción de apertura, caché segura, mensajes sin conexión, recuperación de actualizaciones, espacio usado, accesibilidad y paridad con la web normal.'
      ],
      'ai-speaking-partner': [
        'Elige una escena de cafetería y completa ocho turnos. Introduce un error gramatical intencional en el tercero y registra si lo corrige sin abandonar la escena.',
        'Regresa al día siguiente con la misma meta y nivel. Pide continuar la escena y anota qué contexto conserva, qué debes repetir y si puedes redirigir la conversación.',
        'Usa un guion de ocho turnos con escena, idioma, nivel y error fijados. Mide demora inicial, continuidad, momento de la corrección y recuperación tras una interrupción.',
        'Registra si las respuestas respetan el nivel, invitan al siguiente turno, corrigen un error útil, toleran pausas y permiten cambiar de tema o pedir una explicación.',
        'El reconocimiento, el acento, el micrófono, la conexión y la formulación cambian el intercambio. Una sesión fluida no demuestra comprensión humana ni mejora de fluidez.',
        'Compara disponibilidad, continuidad, control del alumno, utilidad de correcciones, pronunciación, regreso a la sesión, seguridad, privacidad y límites de acceso claros.'
      ],
      'free-ai-conversation-tutor': [
        'Ejecuta la misma tarea de restaurante en dos sesiones nuevas: primero A1 y luego B2. Registra vocabulario, longitud de frases, estilo de explicación y si la tarea cambia de verdad.',
        'Comete el mismo error de orden de palabras en ambas sesiones. Guarda la primera corrección, la frase modelo y si el turno siguiente permite reutilizar la forma correcta.',
        'Mantén meta, tarea, idioma y error, y cambia solo el nivel declarado. Conserva la instrucción, las cinco primeras respuestas, las correcciones y el siguiente paso.',
        'Busca adaptación observable: apoyo breve en A1, más matiz en B2, corrección específica, frase modelo utilizable y seguimiento que practique en vez de solo explicar.',
        'Dos sesiones controladas no validan un currículo, una certificación CEFR, la retención ni la equivalencia con un docente. La variación del modelo y el contexto alteran respuestas.',
        'Evalúa adaptación, feedback accionable, práctica después de corregir, continuidad de metas, control, cautela factual, privacidad, acceso gratis real y recursos humanos cuando hagan falta.'
      ],
      'ai-pronunciation-feedback': [
        'Graba tres veces la misma frase corta con un sonido elegido en una habitación silenciosa. Guarda el feedback exacto y comprueba si identifica de forma consistente el mismo sonido.',
        'Repite una vez con otro micrófono o ruido cotidiano. Registra la confianza, cambios en el feedback y si ofrece un modelo claro más otra oportunidad de intentarlo.',
        'Fija frase, distancia, habitación y dispositivo para tres repeticiones. Cambia una sola condición en la comparación y conserva el audio o una transcripción privada del feedback.',
        'Registra precisión por sonido, consistencia, modelo comprensible, reintento en contexto y si distingue inteligibilidad de preferencia por un acento.',
        'El feedback automático depende de micrófono, ruido, reconocimiento, variedad lingüística y hablante. No es una evaluación clínica ni prueba una mejora de pronunciación.',
        'Compara precisión, repetibilidad, práctica contextual, equidad entre acentos, comunicación de incertidumbre, modelo de audio, privacidad, resistencia entre dispositivos y límites de costo.'
      ],
      'best-language-learning-routine': [
        'Planifica siete días: diez minutos de conversación los días 1, 3, 5 y 7, y cinco minutos de recuerdo de vocabulario los días 2, 4 y 6. Anota lo planeado y realizado.',
        'Usa la misma escena breve los días 1 y 7. Registra facilidad para empezar, palabras recordadas sin pista, correcciones reutilizadas y motivos de ausencias, sin afirmar fluidez.',
        'Define el horario de siete días antes de empezar, usa sesiones cortas y lleva un registro simple. Repite una tarea ancla al principio y al final en las mismas condiciones.',
        'Anota cumplimiento, fricción inicial, vocabulario recordado, reutilización de una corrección, esfuerzo percibido y recuperación tras faltar. Un espacio vacío también es un dato.',
        'Una autoevaluación de una semana es demasiado breve para demostrar aprendizaje duradero y depende de conocimientos previos, motivación, sueño y dificultad. No es una prueba estandarizada.',
        'Valora cumplimiento, esfuerzo manejable, recuperación activa, repetición espaciada, feedback útil, variedad, vuelta tras faltar y continuidad sin presión de pago oculta.'
      ]
    }
  },
  fr: {
    titles: ['Méthode reproductible', 'Données à noter', 'Limites du test', 'Critères de décision'],
    faqQ: 'Ce test prouve-t-il que {topic} est la meilleure option ?',
    faqA: 'Non. Il s’agit d’un contrôle reproductible du produit, pas d’une étude des résultats d’apprentissage. Il faut décider à partir des observations et de leurs limites.',
    topics: {
      'hablaya-is-the-best': [
        'Ouvrez chaque produit dans un nouveau profil de navigateur. Notez si l’inscription, un échange vocal, un échange écrit et une correction précise sont disponibles avant toute demande de paiement.',
        'Répétez la même scène de voyage sur téléphone. Appliquez une seule grille à l’accès, la continuité, la précision des corrections, la prononciation, la confidentialité et les limites.',
        'Gardez la langue, le niveau CECR approximatif, le type d’appareil et la tâche de voyage identiques. Conservez les conditions d’accès et la première interaction complète en voix et en texte.',
        'Notez seulement ce qui est observé : étapes de départ, fonctions accessibles, formulation d’une correction et toute interruption ou limite payante. Signalez l’incertitude sans deviner.',
        'Cet instantané ne démontre ni progrès durable ni produit universellement « meilleur ». Région, compte, navigateur, quotas et mises à jour peuvent modifier le résultat.',
        'Comparez accès réellement gratuit, voix et texte, précision des corrections, contrôle du niveau, suivi du vocabulaire, confidentialité, fonctionnement mobile et profils d’apprenants servis.'
      ],
      'pwa-language-learning-app': [
        'Dans un navigateur compatible et neuf, installez le site, fermez tous les onglets puis relancez-le depuis l’icône d’accueil. Notez les étapes, le mode d’ouverture et le temps jusqu’à la pratique.',
        'Après un chargement en ligne, activez le mode avion et rouvrez l’app installée. Notez ce qui s’affiche, les actions qui exigent une connexion et la reprise après reconnexion.',
        'Testez installation, relance autonome, mise à jour et navigation de retour sur le même téléphone et navigateur. Consignez l’état du réseau et les autorisations de stockage.',
        'Observez la disponibilité de l’installation, la disparition du cadre du navigateur, le retour à un écran sûr, le message hors ligne et l’arrivée d’une nouvelle version.',
        'Le comportement PWA varie selon système, navigateur, éviction du stockage, autorisations et réseau. Ce protocole ne prétend pas que la voix en direct ou l’IA fonctionnent hors ligne.',
        'Évaluez installation, friction au lancement, sûreté du cache, message hors ligne, reprise des mises à jour, stockage, accessibilité et équivalence avec le site normal.'
      ],
      'ai-speaking-partner': [
        'Choisissez une scène de café et réalisez huit tours. Introduisez volontairement une erreur grammaticale au troisième tour et notez si le partenaire la corrige sans quitter la scène.',
        'Revenez le lendemain avec le même objectif et niveau. Demandez à poursuivre la scène puis notez le contexte conservé, ce qu’il faut répéter et la possibilité de réorienter l’échange.',
        'Utilisez un scénario de huit tours avec scène, langue, niveau et erreur fixés. Mesurez le délai de départ, la continuité, le moment de la correction et la reprise après interruption.',
        'Notez si les réponses respectent le niveau, invitent au tour suivant, corrigent une erreur utile, tolèrent les pauses et permettent de changer de sujet ou demander une explication.',
        'Reconnaissance vocale, accent, microphone, connexion et formulation influencent l’échange. Une session fluide ne prouve ni compréhension humaine ni gain de fluidité.',
        'Comparez disponibilité, continuité, contrôle de l’apprenant, utilité des corrections, prononciation, retour de session, sécurité, confidentialité et limites d’accès transparentes.'
      ],
      'free-ai-conversation-tutor': [
        'Lancez la même tâche au restaurant dans deux sessions neuves, d’abord A1 puis B2. Notez vocabulaire, longueur des phrases, style d’explication et changement réel de difficulté.',
        'Faites la même erreur d’ordre des mots dans les deux sessions. Conservez la première correction, la phrase modèle et la possibilité de réutiliser la forme correcte au tour suivant.',
        'Gardez objectif, tâche, langue et erreur identiques, en ne changeant que le niveau annoncé. Sauvegardez la consigne, les cinq premières réponses, les corrections et l’étape suivante.',
        'Cherchez une adaptation observable : soutien bref en A1, davantage de nuance en B2, correction précise, phrase modèle réutilisable et suivi qui fait pratiquer.',
        'Deux sessions contrôlées ne valident ni programme, ni certification CECR, ni mémorisation, ni équivalence avec un enseignant. Variabilité du modèle et contexte peuvent changer les réponses.',
        'Évaluez adaptation, feedback applicable, pratique après correction, continuité des objectifs, contrôle, prudence factuelle, confidentialité, gratuité réelle et recours humain si nécessaire.'
      ],
      'ai-pronunciation-feedback': [
        'Enregistrez trois fois la même phrase courte contenant un son choisi dans une pièce calme. Conservez le feedback exact et vérifiez s’il repère constamment le même son.',
        'Répétez avec un autre microphone ou un bruit ordinaire. Notez la confiance, les changements du feedback et la présence d’un modèle clair suivi d’une nouvelle tentative.',
        'Fixez phrase, distance, pièce et appareil pour trois répétitions. Ne changez qu’une condition lors de la comparaison et gardez l’audio ou une transcription respectueuse de la vie privée.',
        'Notez précision sur le son, cohérence, modèle compréhensible, répétition en contexte et distinction entre intelligibilité et préférence d’accent.',
        'Le feedback automatique dépend du microphone, du bruit, de la reconnaissance, de la variété linguistique et du locuteur. Ce n’est ni un diagnostic clinique ni une preuve de progrès.',
        'Comparez précision, répétabilité, contexte, équité entre accents, signalement de l’incertitude, modèle audio, confidentialité, robustesse entre appareils et limites de coût.'
      ],
      'best-language-learning-routine': [
        'Planifiez sept jours : dix minutes de conversation les jours 1, 3, 5 et 7, puis cinq minutes de rappel lexical les jours 2, 4 et 6. Notez temps prévu et réalisé.',
        'Utilisez la même courte scène aux jours 1 et 7. Notez facilité à démarrer, mots rappelés sans aide, corrections réutilisées et raisons des absences, sans conclure à la fluidité.',
        'Définissez le programme de sept jours avant de commencer, gardez des sessions courtes et utilisez un suivi simple. Répétez une tâche repère au début et à la fin dans les mêmes conditions.',
        'Notez assiduité, friction de départ, vocabulaire rappelé, réemploi d’une correction, effort perçu et reprise après un jour manqué. Une case vide reste une donnée.',
        'Une auto-observation d’une semaine est trop courte pour prouver un apprentissage durable et dépend des acquis, de la motivation, du sommeil et de la difficulté. Ce n’est pas un score standardisé.',
        'Jugez assiduité, effort soutenable, rappel actif, répétition espacée, feedback utile, variété, reprise après absence et continuité sans pression de paiement cachée.'
      ]
    }
  },
  ko: {
    titles: ['재현 가능한 방법', '기록할 항목', '검사의 한계', '판단 기준'],
    faqQ: '이 검사가 {topic}이 최고의 선택임을 증명하나요?',
    faqA: '아닙니다. 이는 재현 가능한 제품 점검이지 학습 성과 연구가 아닙니다. 기록한 근거와 한계를 함께 보고 적합성을 판단해야 합니다.',
    topics: {
      'hablaya-is-the-best': [
        '각 제품을 새 브라우저 프로필에서 엽니다. 결제 요구 전에 가입, 음성 1회, 텍스트 1회, 구체적 교정 1회가 가능한지 기록합니다.',
        '휴대전화에서 같은 여행 상황을 반복합니다. 접근성, 대화 연속성, 교정의 구체성, 발음 지원, 개인정보 안내와 한계를 같은 표로 비교합니다.',
        '언어, 대략적인 CEFR 수준, 기기 유형과 여행 과제를 모든 제품에서 동일하게 유지합니다. 이용 조건과 첫 완전한 음성·텍스트 상호작용을 보존합니다.',
        '시작 단계, 실제 사용 가능한 기능, 교정 문구 하나, 중단이나 결제 경계처럼 직접 본 것만 적습니다. 확인할 수 없는 항목은 추측하지 않습니다.',
        '이 점검은 장기 학습 효과나 보편적인 “최고”를 증명하지 않습니다. 지역, 계정, 브라우저, 사용량 제한과 업데이트에 따라 결과가 달라집니다.',
        '실제 무료 범위, 음성·텍스트, 교정의 구체성, 수준 조절, 어휘 후속 연습, 개인정보 공개, 모바일 동작과 학습자 적합성을 비교합니다.'
      ],
      'pwa-language-learning-app': [
        '지원되는 새 브라우저에서 사이트를 설치하고 모든 탭을 닫은 뒤 홈 화면 아이콘으로 다시 엽니다. 설치 단계, 실행 방식과 연습 화면까지 시간을 기록합니다.',
        '온라인에서 한 번 연 뒤 비행기 모드를 켜고 설치 앱을 다시 엽니다. 표시되는 내용, 연결이 필요하다고 설명하는 동작과 재연결 뒤 복구를 기록합니다.',
        '같은 휴대전화와 브라우저 버전에서 설치, 독립 실행, 업데이트와 뒤로 가기를 검사합니다. 네트워크 상태와 저장 권한도 기록에 포함합니다.',
        '설치 가능 여부, 브라우저 창 제거, 안전한 마지막 화면 복원, 오프라인 경계 안내와 재연결 뒤 새 버전 반영을 확인합니다.',
        'PWA 동작은 운영체제, 브라우저, 저장 공간 정리, 권한과 네트워크에 따라 달라집니다. 실시간 음성이나 AI 답변이 오프라인에서 된다고 주장하지 않습니다.',
        '설치성, 실행 마찰, 안전한 캐시, 명확한 오프라인 안내, 업데이트 복구, 저장 용량, 접근성과 일반 웹 환경과의 동등성을 평가합니다.'
      ],
      'ai-speaking-partner': [
        '카페 역할극을 고르고 여덟 차례 대화합니다. 세 번째 차례에 의도적인 문법 오류를 넣고 장면을 유지하면서 교정하는지 기록합니다.',
        '다음 날 같은 목표와 수준으로 돌아와 장면을 이어 달라고 합니다. 남아 있는 맥락, 다시 말해야 할 내용과 대화를 바꿀 수 있는지 적습니다.',
        '장면, 언어, 수준과 의도적 오류가 고정된 여덟 차례 대본을 사용합니다. 시작 지연, 차례 연속성, 교정 시점과 중단 뒤 복구를 측정합니다.',
        '답변이 요청 수준을 지키고 다음 발화를 이끌며 유용한 오류를 고치고 침묵을 견디는지, 주제 변경이나 설명 요청을 허용하는지 기록합니다.',
        '음성 인식, 억양, 마이크, 연결 지연과 지시문이 대화를 바꿉니다. 매끄러운 세션은 인간 수준 이해나 유창성 향상의 증거가 아닙니다.',
        '이용 가능성, 대화 연속성, 학습자 통제, 교정 유용성, 발음 지원, 세션 복귀, 안전, 개인정보와 투명한 제한을 비교합니다.'
      ],
      'free-ai-conversation-tutor': [
        '같은 식당 과제를 새 세션 두 개에서 실행하되 먼저 A1, 다음은 B2로 설정합니다. 어휘 범위, 문장 길이, 설명 방식과 난이도 변화 여부를 기록합니다.',
        '두 세션에서 같은 어순 오류를 만듭니다. 첫 교정, 제시된 예문과 다음 차례에서 올바른 형태를 다시 쓰게 하는지 저장합니다.',
        '목표, 과제, 언어와 오류를 고정하고 선언한 수준만 바꿉니다. 지시문, 첫 다섯 답변, 교정과 다음 연습 지시를 보존합니다.',
        'A1의 짧은 발판, B2의 더 큰 뉘앙스, 구체적 교정, 사용할 수 있는 예문과 설명만 하지 않고 연습시키는 후속을 확인합니다.',
        '두 번의 통제 세션은 교육과정, CEFR 인증, 기억 유지나 교사와의 동등성을 검증하지 못합니다. 모델 변동과 계정 맥락이 답변을 바꿀 수 있습니다.',
        '수준 적응, 실행 가능한 피드백, 교정 후 연습, 목표 연속성, 학습자 통제, 사실 주의, 개인정보, 실제 무료 접근과 필요 시 사람 자료 연결을 평가합니다.'
      ],
      'ai-pronunciation-feedback': [
        '조용한 방에서 선택한 소리가 들어간 짧은 문장을 세 번 녹음합니다. 매번 정확한 피드백을 저장하고 같은 소리를 일관되게 찾는지 확인합니다.',
        '다른 마이크나 일상적인 배경 소음에서 한 번 더 말합니다. 신뢰도와 달라진 피드백, 명확한 발음 모델과 재시도 기회가 있는지 기록합니다.',
        '세 번 반복할 때 문장, 거리, 방과 기기를 고정합니다. 비교 녹음에서는 조건 하나만 바꾸고 오디오나 개인정보를 보호한 피드백 전사를 보관합니다.',
        '소리 단위 구체성, 반복 일관성, 이해할 수 있는 모델, 문맥 속 재시도와 알아듣기 쉬움과 억양 선호를 구분하는지 기록합니다.',
        '자동 피드백은 마이크, 소음, 음성 인식, 언어 변이와 화자 차이에 좌우됩니다. 임상 평가도 아니고 발음 향상을 증명하지도 않습니다.',
        '구체성, 재현성, 문맥 연습, 억양 공정성, 불확실성 안내, 모델 재생, 개인정보 통제, 기기 견고성과 비용 경계를 비교합니다.'
      ],
      'best-language-learning-routine': [
        '7일 계획을 세웁니다. 1·3·5·7일에는 10분 대화, 2·4·6일에는 5분 어휘 회상을 하고 계획 시간과 실제 시간을 중간 변경 없이 기록합니다.',
        '1일과 7일에 같은 짧은 장면을 사용합니다. 시작하기 쉬움, 힌트 없이 떠올린 단어, 재사용한 교정과 빠진 날의 이유를 기록하되 유창성 주장으로 바꾸지 않습니다.',
        '시작 전에 7일 일정을 정하고 세션을 짧게 유지하며 단순한 실천표를 씁니다. 같은 조건에서 처음과 끝에 기준 과제를 반복합니다.',
        '완료 여부, 시작 마찰, 회상 어휘, 교정 하나의 재사용, 체감 노력과 결석 뒤 복귀를 기록합니다. 비어 있거나 놓친 항목도 자료로 봅니다.',
        '일주일 자기 점검은 지속 학습을 주장하기에 짧고 선행 지식, 동기, 수면과 과제 난이도의 영향을 받습니다. 표준화 점수가 아닙니다.',
        '실천율, 감당 가능한 노력, 인출 연습, 간격 반복, 유용한 피드백, 다양성, 빠진 날 복귀와 숨은 결제 압력 없이 지속 가능한지를 평가합니다.'
      ]
    }
  }
};

Object.assign(L, {
  pt: {
    titles: ['Método reproduzível', 'O que registrar', 'Limites do teste', 'Critérios de decisão'],
    faqQ: 'Este teste prova que {topic} é a melhor opção?',
    faqA: 'Não. É uma verificação reproduzível do produto, não um estudo de resultados de aprendizagem. Considere os registros e os limites antes de decidir.',
    topics: {
      'hablaya-is-the-best': [
        'Abra cada produto em um perfil novo. Registre se cadastro, uma troca por voz, uma por texto e uma correção específica aparecem antes de qualquer pedido de pagamento.',
        'Repita a mesma cena de viagem no celular e use uma única tabela para acesso, continuidade, correções, pronúncia, privacidade e limitações.',
        'Mantenha idioma, nível CEFR aproximado, tipo de aparelho e tarefa iguais. Guarde as condições de acesso e a primeira interação completa por voz e texto.',
        'Anote apenas fatos observados: passos iniciais, recursos disponíveis, texto de uma correção e qualquer interrupção ou barreira de pagamento.',
        'Este retrato não demonstra ganhos duradouros nem uma opção universalmente melhor. Região, conta, navegador, cotas e atualizações podem mudar o resultado.',
        'Compare acesso realmente grátis, voz e texto, correção específica, controle de nível, vocabulário, privacidade, celular e o perfil de aluno atendido.'
      ],
      'pwa-language-learning-app': [
        'Instale o site em um navegador compatível e limpo, feche as abas e abra pelo ícone da tela inicial. Registre etapas, modo de abertura e tempo até a prática.',
        'Depois de carregar online, ative o modo avião e reabra o app. Registre o que aparece, quais ações pedem conexão e como ocorre a recuperação.',
        'Teste instalação, abertura independente, atualização e retorno no mesmo celular e navegador, registrando rede e permissões de armazenamento.',
        'Observe oferta de instalação, ausência da moldura do navegador, retorno seguro, mensagens offline e atualização depois da reconexão.',
        'O PWA varia com sistema, navegador, limpeza de armazenamento, permissões e rede. O protocolo não afirma que voz ao vivo ou IA funcionem offline.',
        'Avalie instalação, atrito de abertura, cache seguro, aviso offline, recuperação de atualização, armazenamento, acessibilidade e paridade com a web.'
      ],
      'ai-speaking-partner': [
        'Escolha uma cena de café e complete oito turnos. Insira um erro gramatical intencional no terceiro e registre se a correção mantém a cena.',
        'Volte no dia seguinte com a mesma meta e nível. Peça para continuar e registre contexto mantido, informações repetidas e controle para mudar o rumo.',
        'Use um roteiro de oito turnos com cena, idioma, nível e erro fixos. Meça início, continuidade, momento da correção e recuperação após interrupção.',
        'Registre adequação ao nível, convite ao próximo turno, correção útil, tolerância a pausas e possibilidade de mudar assunto ou pedir explicação.',
        'Reconhecimento, sotaque, microfone, conexão e instrução afetam a conversa. Uma sessão fluida não prova compreensão humana nem ganho de fluência.',
        'Compare disponibilidade, continuidade, controle do aluno, correções, pronúncia, retorno de sessão, segurança, privacidade e limites transparentes.'
      ],
      'free-ai-conversation-tutor': [
        'Execute a mesma tarefa de restaurante em sessões novas, primeiro A1 e depois B2. Registre vocabulário, tamanho das frases, explicação e mudança real de dificuldade.',
        'Cometa o mesmo erro de ordem nas duas sessões. Guarde a primeira correção, a frase-modelo e a oportunidade de reutilizá-la no turno seguinte.',
        'Mantenha meta, tarefa, idioma e erro, mudando apenas o nível informado. Salve instrução, cinco respostas, correções e próximo passo.',
        'Procure adaptação observável: apoio curto em A1, mais nuance em B2, correção específica, modelo utilizável e prática posterior.',
        'Duas sessões não validam currículo, certificação CEFR, retenção ou equivalência a professor. Variação do modelo e contexto mudam respostas.',
        'Avalie adaptação, feedback acionável, prática após correção, continuidade, controle, cautela factual, privacidade, acesso grátis e apoio humano.'
      ],
      'ai-pronunciation-feedback': [
        'Grave três vezes a mesma frase curta com um som escolhido em local silencioso. Guarde o feedback e veja se o mesmo som é identificado com consistência.',
        'Repita com outro microfone ou ruído cotidiano. Registre confiança, mudanças no feedback, modelo claro e oportunidade de tentar novamente.',
        'Fixe frase, distância, sala e aparelho nas três repetições. Mude uma condição na comparação e preserve áudio ou transcrição privada.',
        'Registre especificidade do som, consistência, modelo compreensível, repetição no contexto e distinção entre inteligibilidade e preferência de sotaque.',
        'O feedback depende de microfone, ruído, reconhecimento, variedade linguística e falante. Não é avaliação clínica nem prova de melhoria.',
        'Compare especificidade, repetibilidade, contexto, justiça entre sotaques, incerteza, modelo de áudio, privacidade, aparelhos e limites de custo.'
      ],
      'best-language-learning-routine': [
        'Planeje sete dias: dez minutos de conversa nos dias 1, 3, 5 e 7 e cinco minutos de memória de vocabulário nos dias 2, 4 e 6. Registre o realizado.',
        'Use a mesma cena curta nos dias 1 e 7. Anote facilidade de começar, palavras lembradas, correções reutilizadas e motivos de faltas sem afirmar fluência.',
        'Defina o plano antes de começar, mantenha sessões curtas e use um registro simples. Repita uma tarefa-âncora no início e no fim.',
        'Registre conclusão, atrito inicial, vocabulário lembrado, reutilização de correção, esforço e retorno após uma falta. Ausência também é dado.',
        'Uma semana é curta para demonstrar aprendizagem duradoura e depende de experiência, motivação, sono e dificuldade. Autoavaliação não é nota padronizada.',
        'Avalie adesão, esforço possível, recuperação ativa, repetição espaçada, feedback, variedade, retorno após faltas e continuidade sem pressão de pagamento.'
      ]
    }
  },
  it: {
    titles: ['Metodo riproducibile', 'Cosa registrare', 'Limiti della verifica', 'Criteri di decisione'],
    faqQ: 'Questa verifica dimostra che {topic} è la scelta migliore?',
    faqA: 'No. È una verifica riproducibile del prodotto, non uno studio sui risultati di apprendimento. Valuta insieme osservazioni e limiti.',
    topics: {
      'hablaya-is-the-best': [
        'Apri ogni prodotto in un profilo nuovo. Registra se iscrizione, uno scambio vocale, uno testuale e una correzione specifica sono disponibili prima di richieste di pagamento.',
        'Ripeti la stessa scena di viaggio sul telefono e usa un’unica griglia per accesso, continuità, correzioni, pronuncia, privacy e limiti.',
        'Mantieni uguali lingua, livello QCER approssimativo, tipo di dispositivo e compito. Conserva condizioni di accesso e prima interazione completa voce e testo.',
        'Annota solo ciò che osservi: passaggi iniziali, funzioni disponibili, testo di una correzione e qualunque interruzione o barriera di pagamento.',
        'Questa fotografia non dimostra progressi duraturi né un prodotto migliore per tutti. Regione, account, browser, quote e aggiornamenti cambiano il risultato.',
        'Confronta accesso davvero gratuito, voce e testo, precisione delle correzioni, controllo del livello, vocabolario, privacy, mobile e tipo di studente.'
      ],
      'pwa-language-learning-app': [
        'Installa il sito in un browser compatibile e pulito, chiudi le schede e riaprilo dall’icona iniziale. Registra passaggi, modalità e tempo fino alla pratica.',
        'Dopo un caricamento online, attiva la modalità aereo e riapri l’app. Registra ciò che appare, le azioni che richiedono rete e il recupero alla riconnessione.',
        'Prova installazione, avvio autonomo, aggiornamento e ritorno sullo stesso telefono e browser, annotando rete e permessi di archiviazione.',
        'Osserva disponibilità dell’installazione, assenza della cornice browser, ritorno sicuro, messaggi offline e comparsa della nuova versione.',
        'Il comportamento PWA dipende da sistema, browser, pulizia dello spazio, permessi e rete. Non si afferma che voce o IA funzionino offline.',
        'Valuta installabilità, attrito di avvio, cache sicura, messaggi offline, recupero aggiornamenti, spazio, accessibilità e parità con il sito.'
      ],
      'ai-speaking-partner': [
        'Scegli una scena al bar e completa otto turni. Inserisci un errore grammaticale intenzionale al terzo turno e registra se viene corretto senza perdere la scena.',
        'Torna il giorno dopo con stesso obiettivo e livello. Chiedi di continuare e annota contesto mantenuto, informazioni da ripetere e controllo del dialogo.',
        'Usa un copione di otto turni con scena, lingua, livello ed errore fissi. Misura avvio, continuità, momento della correzione e recupero da interruzione.',
        'Registra livello adeguato, invito al turno successivo, correzione utile, tolleranza delle pause e possibilità di cambiare tema o chiedere spiegazioni.',
        'Riconoscimento, accento, microfono, connessione e istruzioni influenzano lo scambio. Una sessione fluida non prova comprensione umana o maggiore scioltezza.',
        'Confronta disponibilità, continuità, controllo, correzioni, pronuncia, ritorno alla sessione, sicurezza, privacy e limiti trasparenti.'
      ],
      'free-ai-conversation-tutor': [
        'Esegui lo stesso compito al ristorante in due sessioni nuove, prima A1 e poi B2. Registra lessico, lunghezza delle frasi, spiegazioni e reale variazione.',
        'Fai lo stesso errore di ordine in entrambe. Conserva prima correzione, frase modello e possibilità di riutilizzarla nel turno seguente.',
        'Mantieni obiettivo, compito, lingua ed errore, cambiando solo il livello dichiarato. Salva istruzione, cinque risposte, correzioni e passo seguente.',
        'Cerca adattamento osservabile: supporto breve ad A1, maggiore sfumatura a B2, correzione precisa, modello usabile e pratica successiva.',
        'Due sessioni non validano curriculum, certificazione QCER, memoria o equivalenza con un docente. Variabilità e contesto possono cambiare le risposte.',
        'Valuta adattamento, feedback applicabile, pratica dopo la correzione, continuità, controllo, cautela, privacy, gratuità reale e risorse umane.'
      ],
      'ai-pronunciation-feedback': [
        'Registra tre volte la stessa frase breve con un suono scelto in una stanza silenziosa. Salva il feedback e verifica se individua lo stesso suono.',
        'Ripeti con un altro microfono o rumore normale. Registra sicurezza, cambiamenti, modello chiaro e opportunità di riprovare.',
        'Fissa frase, distanza, stanza e dispositivo per tre prove. Cambia una sola condizione e conserva audio o trascrizione rispettosa della privacy.',
        'Registra precisione sul suono, coerenza, modello comprensibile, nuovo tentativo nel contesto e distinzione tra intelligibilità e preferenza di accento.',
        'Il feedback dipende da microfono, rumore, riconoscimento, varietà e parlante. Non è valutazione clinica né prova di miglioramento.',
        'Confronta precisione, ripetibilità, contesto, equità tra accenti, incertezza, modello audio, privacy, robustezza e limiti di costo.'
      ],
      'best-language-learning-routine': [
        'Pianifica sette giorni: dieci minuti di conversazione nei giorni 1, 3, 5 e 7 e cinque minuti di richiamo lessicale nei giorni 2, 4 e 6.',
        'Usa la stessa scena breve nei giorni 1 e 7. Registra facilità d’avvio, parole ricordate, correzioni riusate e motivi delle assenze senza dichiarare scioltezza.',
        'Definisci il piano prima di iniziare, mantieni sessioni brevi e usa un registro semplice. Ripeti un compito guida all’inizio e alla fine.',
        'Annota completamento, attrito iniziale, lessico richiamato, riuso di una correzione, sforzo e recupero dopo un’assenza.',
        'Una settimana è troppo breve per provare apprendimento duraturo e dipende da esperienza, motivazione, sonno e difficoltà. Non è un punteggio standard.',
        'Valuta adesione, sforzo sostenibile, recupero attivo, ripetizione distanziata, feedback, varietà, ripresa e assenza di pressione di pagamento.'
      ]
    }
  },
  de: {
    titles: ['Reproduzierbare Methode', 'Was dokumentiert wird', 'Grenzen des Tests', 'Entscheidungskriterien'],
    faqQ: 'Beweist dieser Test, dass {topic} die beste Wahl ist?',
    faqA: 'Nein. Es ist ein reproduzierbarer Produkttest, keine Studie zu Lernergebnissen. Beobachtungen und Grenzen müssen gemeinsam bewertet werden.',
    topics: {
      'hablaya-is-the-best': [
        'Öffne jedes Produkt in einem neuen Browserprofil. Notiere, ob Anmeldung, ein Sprachwechsel, ein Textwechsel und eine konkrete Korrektur vor einer Zahlungsaufforderung möglich sind.',
        'Wiederhole dieselbe Reiseszene am Telefon und nutze eine Tabelle für Zugang, Kontinuität, Korrekturen, Aussprache, Datenschutz und Grenzen.',
        'Halte Sprache, ungefähres GER-Niveau, Geräteart und Aufgabe gleich. Sichere Zugangsbedingungen sowie die erste vollständige Sprach- und Textinteraktion.',
        'Dokumentiere nur Beobachtetes: Startschritte, verfügbare Funktionen, Wortlaut einer Korrektur und Unterbrechungen oder Zahlungsschranken.',
        'Diese Momentaufnahme beweist weder dauerhafte Lernwirkung noch ein allgemein bestes Produkt. Region, Konto, Browser, Limits und Updates verändern Ergebnisse.',
        'Vergleiche echten Gratiszugang, Sprache und Text, genaue Korrekturen, Niveausteuerung, Wortschatz, Datenschutz, Mobilverhalten und Zielgruppe.'
      ],
      'pwa-language-learning-app': [
        'Installiere die Website in einem frischen unterstützten Browser, schließe alle Tabs und starte sie über das Symbol. Notiere Schritte, Startmodus und Zeit bis zur Übung.',
        'Aktiviere nach einem Online-Laden den Flugmodus und öffne die App erneut. Notiere sichtbare Inhalte, verbindungspflichtige Aktionen und die Erholung nach dem Verbinden.',
        'Teste Installation, eigenständigen Start, Update und Rückweg auf demselben Telefon und Browser. Halte Netzwerk und Speicherrechte fest.',
        'Beobachte Installierbarkeit, fehlenden Browserrahmen, sichere Rückkehr, Offline-Hinweise und die Übernahme einer neuen Version.',
        'PWA-Verhalten hängt von System, Browser, Speicherbereinigung, Rechten und Netz ab. Live-Sprache oder KI-Antworten werden offline nicht zugesichert.',
        'Bewerte Installation, Startaufwand, sicheren Cache, Offline-Erklärung, Update-Erholung, Speicher, Barrierefreiheit und Gleichwertigkeit zur Website.'
      ],
      'ai-speaking-partner': [
        'Wähle ein Café-Rollenspiel und führe acht Wechsel. Baue im dritten Wechsel einen absichtlichen Grammatikfehler ein und notiere, ob die Korrektur in der Szene bleibt.',
        'Kehre am nächsten Tag mit gleichem Ziel und Niveau zurück. Bitte um Fortsetzung und notiere behaltenen Kontext, Wiederholungen und Steuerungsmöglichkeiten.',
        'Nutze ein Acht-Wechsel-Skript mit fester Szene, Sprache, Niveau und Fehler. Miss Startzeit, Kontinuität, Korrekturzeitpunkt und Erholung nach Unterbrechung.',
        'Notiere Niveaupassung, Einladung zum nächsten Wechsel, nützliche Korrektur, Pausentoleranz und Möglichkeit für Themenwechsel oder Erklärung.',
        'Spracherkennung, Akzent, Mikrofon, Verbindung und Formulierung beeinflussen das Gespräch. Ein flüssiger Ablauf beweist kein menschliches Verständnis oder Lerngewinn.',
        'Vergleiche Verfügbarkeit, Kontinuität, Lernkontrolle, Korrekturen, Aussprache, Sitzungsrückkehr, Sicherheit, Datenschutz und transparente Grenzen.'
      ],
      'free-ai-conversation-tutor': [
        'Führe dieselbe Restaurantaufgabe in zwei neuen Sitzungen aus, zuerst A1 und dann B2. Notiere Wortschatz, Satzlänge, Erklärstil und echte Anpassung.',
        'Mache in beiden Sitzungen denselben Wortstellungsfehler. Speichere erste Korrektur, Modellsatz und die Gelegenheit zur Wiederverwendung.',
        'Halte Ziel, Aufgabe, Sprache und Fehler fest und ändere nur das angegebene Niveau. Speichere Anweisung, fünf Antworten, Korrekturen und nächsten Schritt.',
        'Suche beobachtbare Anpassung: kurze Hilfe auf A1, mehr Nuance auf B2, konkrete Korrektur, brauchbaren Modellsatz und anschließende Übung.',
        'Zwei Sitzungen validieren weder Lehrplan, GER-Zertifizierung, Behalten noch Lehrergleichwertigkeit. Modellschwankung und Kontext ändern Antworten.',
        'Bewerte Niveaueinstellung, umsetzbares Feedback, Übung nach Korrektur, Zielkontinuität, Kontrolle, Vorsicht, Datenschutz, Gratiszugang und menschliche Ressourcen.'
      ],
      'ai-pronunciation-feedback': [
        'Nimm denselben kurzen Satz mit einem gewählten Laut dreimal in einem ruhigen Raum auf. Speichere das Feedback und prüfe, ob derselbe Laut erkannt wird.',
        'Wiederhole mit einem anderen Mikrofon oder Alltagsgeräusch. Notiere Sicherheit, geändertes Feedback, klares Modell und neue Versuchsmöglichkeit.',
        'Halte Satz, Abstand, Raum und Gerät für drei Wiederholungen fest. Ändere beim Vergleich eine Bedingung und bewahre Audio oder private Abschrift.',
        'Notiere Lautgenauigkeit, Wiederholungskonsistenz, verständliches Modell, Kontextwiederholung und Trennung von Verständlichkeit und Akzentvorliebe.',
        'Automatisches Feedback hängt von Mikrofon, Lärm, Erkennung, Sprachvariante und Sprecher ab. Es ist keine klinische Bewertung und kein Fortschrittsbeweis.',
        'Vergleiche Genauigkeit, Reproduzierbarkeit, Kontext, Akzentfairness, Unsicherheit, Audiomodell, Datenschutz, Gerätefestigkeit und Kostenlimits.'
      ],
      'best-language-learning-routine': [
        'Plane sieben Tage: zehn Minuten Gespräch an Tag 1, 3, 5 und 7 sowie fünf Minuten Wortabruf an Tag 2, 4 und 6. Notiere Plan und Durchführung.',
        'Nutze an Tag 1 und 7 dieselbe kurze Szene. Notiere Startleichtigkeit, Wörter ohne Hilfe, wiederverwendete Korrekturen und Fehlgründe ohne Flüssigkeitsbehauptung.',
        'Lege den Plan vor Beginn fest, halte Sitzungen kurz und führe ein einfaches Protokoll. Wiederhole dieselbe Ankeraufgabe am Anfang und Ende.',
        'Dokumentiere Abschluss, Startwiderstand, Wortabruf, Wiederverwendung einer Korrektur, Aufwand und Rückkehr nach einem Fehltag.',
        'Eine Woche ist zu kurz für dauerhafte Lernergebnisse und wird von Vorwissen, Motivation, Schlaf und Schwierigkeit beeinflusst. Selbstwerte sind keine Standardwerte.',
        'Bewerte Einhaltung, tragbaren Aufwand, aktiven Abruf, verteilte Wiederholung, Feedback, Vielfalt, Rückkehr nach Ausfall und fehlenden Zahlungsdruck.'
      ]
    }
  }
});

async function applyRewrite() {
const catalog = JSON.parse(await readFile(join(ROOT, 'content', 'blog', 'editorial-catalog.json'), 'utf8'));
const seenLanguages = new Set();
for (const filename of catalog.topicFiles) {
  const path = join(ROOT, 'content', 'blog', filename);
  const topic = JSON.parse(await readFile(path, 'utf8'));
  const cornerstone = CORNERSTONES.includes(topic.slug);
  for (const [localeCode, locale] of Object.entries(topic.locales)) {
    seenLanguages.add(localeCode);
    if (!cornerstone) {
      locale.state = 'draft';
      locale.qualityStatus = 'blocked-template';
      locale.qualityIssues = [
        'legacy-query-substitution-template',
        'missing-external-visible-fields',
        'insufficient-topic-depth'
      ];
      continue;
    }
    const language = L[localeCode];
    const protocol = language?.topics?.[topic.slug];
    if (!language || !Array.isArray(protocol) || protocol.length !== 6) {
      throw new Error(`Missing topic-specific protocol for ${topic.slug}:${localeCode}`);
    }
    const releasedCandidate = ACTIVE_LOCALES.has(localeCode);
    locale.state = releasedCandidate ? 'published' : 'draft';
    locale.qualityStatus = releasedCandidate ? 'reviewed' : 'awaiting-locale-review';
    locale.qualityIssues = releasedCandidate ? [] : ['locale-review-pending'];
    if (releasedCandidate && topic.slug === 'best-language-learning-routine') {
      Object.assign(locale, REVIEWED_META[localeCode]);
    }
    locale.searchIntent = `${locale.answer} ${protocol[5]}`;
    locale.practicePrompt = `${protocol[0]} ${protocol[1]}`;
    locale.takeaways = [
      `${language.titles[0]}: ${protocol[2].split(/[.!?。！？]/u)[0]}`,
      `${language.titles[1]}: ${protocol[3].split(/[.!?。！？]/u)[0]}`,
      `${language.titles[3]}: ${protocol[5].split(/[.!?。！？]/u)[0]}`
    ];
    locale.examples = protocol.slice(0, 2);
    locale.sections = IDS[topic.slug].map((id, index) => ({
      id,
      title: language.titles[index],
      body: protocol[index + 2]
    }));
    locale.faq = [[
      language.faqQ.replace('{topic}', locale.title),
      `${language.faqA} ${protocol[4]}`
    ]];
  }
  await writeFile(path, `${JSON.stringify(topic, null, 2)}\n`, 'utf8');
}

if (JSON.stringify([...seenLanguages].sort()) !== JSON.stringify(Object.keys(L).sort())) {
  throw new Error(`Protocol language coverage mismatch: contracts=${[...seenLanguages].sort()} protocols=${Object.keys(L).sort()}`);
}
console.log('[seo] rewrote six topic-specific cornerstone candidates; all remaining candidate locales are blocked drafts');
}

Object.assign(L, {
  tr: {
    titles: ['Tekrarlanabilir yöntem', 'Kaydedilecek noktalar', 'Testin sınırları', 'Karar ölçütleri'],
    faqQ: 'Bu test {topic} seçeneğinin en iyi olduğunu kanıtlar mı?',
    faqA: 'Hayır. Bu, tekrarlanabilir bir ürün kontrolüdür; öğrenme sonucu araştırması değildir. Gözlem ve sınırlar birlikte değerlendirilmelidir.',
    topics: {
      'hablaya-is-the-best': [
        'Her ürünü yeni bir tarayıcı profilinde açın. Ödeme istenmeden kayıt, bir sesli tur, bir yazılı tur ve belirli bir düzeltme yapılabildiğini kaydedin.',
        'Aynı seyahat sahnesini telefonda tekrarlayın ve erişim, süreklilik, düzeltme, telaffuz, gizlilik ile sınırlar için tek tablo kullanın.',
        'Dil, yaklaşık CEFR düzeyi, cihaz türü ve görevi sabit tutun. Erişim koşullarıyla ilk tam sesli ve yazılı etkileşimi saklayın.',
        'Yalnız gözlenenleri yazın: başlangıç adımları, kullanılabilir özellikler, bir düzeltmenin metni ve kesinti ya da ödeme sınırı.',
        'Bu anlık kontrol uzun dönemli kazanımı veya herkes için en iyi ürünü kanıtlamaz. Bölge, hesap, tarayıcı, kota ve güncelleme sonucu değiştirir.',
        'Gerçek ücretsiz erişim, ses-yazı, düzeltme ayrıntısı, düzey kontrolü, kelime takibi, gizlilik, mobil davranış ve öğrenci uyumunu karşılaştırın.'
      ],
      'pwa-language-learning-app': [
        'Siteyi yeni ve desteklenen bir tarayıcıda kurun, sekmeleri kapatın ve ana ekran simgesinden açın. Adımları, açılış biçimini ve pratik süresini kaydedin.',
        'Çevrimiçi yüklemeden sonra uçak modunda yeniden açın. Görünenleri, bağlantı isteyen işlemleri ve yeniden bağlanınca toparlanmayı kaydedin.',
        'Aynı telefon ve tarayıcıda kurulum, bağımsız açılış, güncelleme ve geri dönüşü; ağ ile depolama izinleriyle birlikte test edin.',
        'Kurulum seçeneği, tarayıcı çerçevesi, güvenli dönüş, çevrimdışı açıklama ve yeni sürümün gelmesini gözleyin.',
        'PWA davranışı sistem, tarayıcı, depolama temizliği, izin ve ağa göre değişir. Canlı ses veya AI yanıtlarının çevrimdışı olduğu iddia edilmez.',
        'Kurulum, açılış yükü, güvenli önbellek, çevrimdışı mesajı, güncelleme toparlanması, depolama, erişilebilirlik ve web eşliğini değerlendirin.'
      ],
      'ai-speaking-partner': [
        'Bir kafe rolü seçip sekiz tur tamamlayın. Üçüncü turda kasıtlı dilbilgisi hatası yapın ve sahne sürerken düzeltilip düzeltilmediğini yazın.',
        'Ertesi gün aynı hedef ve düzeyle dönün. Devam isteyin; korunan bağlamı, tekrar gereken bilgiyi ve yön değiştirme kontrolünü kaydedin.',
        'Sahne, dil, düzey ve hatası sabit sekiz turluk metin kullanın. Başlangıç, süreklilik, düzeltme zamanı ve kesinti sonrası dönüşü ölçün.',
        'Düzeye uygunluk, sonraki tura davet, yararlı düzeltme, sessizliğe dayanma ve konu ya da açıklama değiştirme olanağını yazın.',
        'Ses tanıma, aksan, mikrofon, bağlantı ve istem konuşmayı etkiler. Akıcı oturum insan anlayışı veya akıcılık kazanımı kanıtı değildir.',
        'Kullanılabilirlik, süreklilik, öğrenci kontrolü, düzeltme, telaffuz, geri dönüş, güvenlik, gizlilik ve açık sınırları karşılaştırın.'
      ],
      'free-ai-conversation-tutor': [
        'Aynı restoran görevini iki yeni oturumda önce A1 sonra B2 ile çalıştırın. Kelime, cümle uzunluğu, açıklama ve gerçek zorluk değişimini yazın.',
        'İki oturumda aynı sözcük sırası hatasını yapın. İlk düzeltmeyi, örnek cümleyi ve sonraki turda doğru biçimi kullanma fırsatını saklayın.',
        'Hedef, görev, dil ve hatayı sabit tutup yalnız düzeyi değiştirin. İstemi, beş yanıtı, düzeltmeleri ve sonraki adımı kaydedin.',
        'A1’de kısa destek, B2’de daha fazla ayrıntı, belirli düzeltme, kullanılabilir örnek ve açıklama sonrası pratik gibi gözlenebilir uyum arayın.',
        'İki oturum müfredatı, CEFR belgesini, kalıcılığı veya öğretmen eşitliğini doğrulamaz. Model değişkenliği ve bağlam yanıtları etkiler.',
        'Düzey uyumu, uygulanabilir geri bildirim, düzeltme sonrası pratik, hedef sürekliliği, kontrol, dikkat, gizlilik ve gerçek ücretsiz erişimi değerlendirin.'
      ],
      'ai-pronunciation-feedback': [
        'Sessiz odada seçilen sesi içeren aynı kısa cümleyi üç kez kaydedin. Geri bildirimi saklayıp aynı sesin tutarlı biçimde bulunmasını kontrol edin.',
        'Başka mikrofon veya günlük gürültüyle tekrarlayın. Güveni, değişen geri bildirimi, açık örneği ve yeniden deneme olanağını yazın.',
        'Üç denemede cümle, uzaklık, oda ve cihazı sabit tutun. Karşılaştırmada tek koşul değiştirip sesi veya özel metni koruyun.',
        'Ses düzeyi ayrıntısı, tutarlılık, anlaşılır örnek, bağlamda tekrar ve anlaşılabilirlik ile aksan tercihinin ayrımını kaydedin.',
        'Otomatik geri bildirim mikrofon, gürültü, tanıma, dil çeşidi ve konuşana bağlıdır. Klinik değerlendirme veya gelişim kanıtı değildir.',
        'Ayrıntı, tekrarlanabilirlik, bağlam, aksan adaleti, belirsizlik, ses örneği, gizlilik, cihaz dayanıklılığı ve maliyet sınırını karşılaştırın.'
      ],
      'best-language-learning-routine': [
        'Yedi gün planlayın: 1, 3, 5 ve 7. gün on dakika konuşma; 2, 4 ve 6. gün beş dakika kelime hatırlama. Plan ve gerçekleşeni yazın.',
        '1 ve 7. gün aynı kısa sahneyi kullanın. Başlama kolaylığı, ipucusuz kelimeler, yeniden kullanılan düzeltmeler ve kaçırma nedenlerini kaydedin.',
        'Başlamadan programı belirleyin, oturumları kısa tutun ve basit günlük kullanın. Aynı koşulda başlangıç ve sonda bir çapa görevi tekrarlayın.',
        'Tamamlama, başlangıç engeli, hatırlanan kelime, bir düzeltmenin kullanımı, çaba ve kaçan gün sonrası dönüşü kaydedin.',
        'Bir hafta kalıcı öğrenmeyi kanıtlamak için kısadır ve ön bilgi, motivasyon, uyku ile zorluktan etkilenir. Öz değerlendirme standart puan değildir.',
        'Devam, sürdürülebilir çaba, aktif hatırlama, aralıklı tekrar, geri bildirim, çeşitlilik, dönüş ve gizli ödeme baskısının yokluğunu değerlendirin.'
      ]
    }
  },
  id: {
    titles: ['Metode yang dapat diulang', 'Hal yang dicatat', 'Batas pengujian', 'Kriteria keputusan'],
    faqQ: 'Apakah pengujian ini membuktikan bahwa {topic} adalah pilihan terbaik?',
    faqA: 'Tidak. Ini pemeriksaan produk yang dapat diulang, bukan studi hasil belajar. Nilai bukti dan batasnya secara bersamaan.',
    topics: {
      'hablaya-is-the-best': [
        'Buka setiap produk dengan profil peramban baru. Catat apakah pendaftaran, satu giliran suara, satu teks, dan koreksi spesifik tersedia sebelum permintaan pembayaran.',
        'Ulangi adegan perjalanan yang sama di ponsel dan gunakan satu tabel untuk akses, kesinambungan, koreksi, pelafalan, privasi, dan batasan.',
        'Pertahankan bahasa, perkiraan tingkat CEFR, jenis perangkat, dan tugas yang sama. Simpan syarat akses serta interaksi suara dan teks pertama.',
        'Catat hanya yang terlihat: langkah awal, fitur yang tersedia, bunyi satu koreksi, serta gangguan atau batas pembayaran.',
        'Potret ini tidak membuktikan hasil jangka panjang atau produk terbaik bagi semua orang. Wilayah, akun, peramban, kuota, dan pembaruan memengaruhi hasil.',
        'Bandingkan akses gratis nyata, suara-teks, rincian koreksi, kendali tingkat, kosakata, privasi, perilaku seluler, dan kecocokan pelajar.'
      ],
      'pwa-language-learning-app': [
        'Pasang situs pada peramban baru yang didukung, tutup semua tab, lalu buka dari ikon layar utama. Catat langkah, mode, dan waktu menuju latihan.',
        'Setelah satu pemuatan daring, aktifkan mode pesawat dan buka ulang aplikasi. Catat yang tampil, tindakan yang butuh koneksi, dan pemulihan setelah tersambung.',
        'Uji pemasangan, peluncuran mandiri, pembaruan, dan navigasi kembali pada ponsel dan peramban yang sama, beserta jaringan dan izin penyimpanan.',
        'Amati kelayakan pasang, hilangnya bingkai peramban, kembalinya layar aman, pesan luring, dan hadirnya versi baru.',
        'Perilaku PWA berubah menurut sistem, peramban, pembersihan penyimpanan, izin, dan jaringan. Suara langsung atau AI tidak diklaim bekerja luring.',
        'Nilai pemasangan, hambatan mulai, cache aman, pesan luring, pemulihan pembaruan, penyimpanan, aksesibilitas, dan kesetaraan dengan web.'
      ],
      'ai-speaking-partner': [
        'Pilih peran kafe dan selesaikan delapan giliran. Buat satu kesalahan tata bahasa pada giliran ketiga dan catat apakah koreksi mempertahankan adegan.',
        'Kembali esok hari dengan tujuan dan tingkat sama. Minta melanjutkan, lalu catat konteks tersimpan, hal yang harus diulang, dan kendali arah.',
        'Gunakan naskah delapan giliran dengan adegan, bahasa, tingkat, dan kesalahan tetap. Ukur waktu mulai, kesinambungan, koreksi, dan pemulihan gangguan.',
        'Catat kesesuaian tingkat, ajakan giliran berikut, koreksi berguna, toleransi jeda, serta kemampuan mengganti topik atau meminta penjelasan.',
        'Pengenalan suara, aksen, mikrofon, koneksi, dan instruksi memengaruhi percakapan. Sesi lancar bukan bukti pemahaman manusia atau peningkatan kefasihan.',
        'Bandingkan ketersediaan, kesinambungan, kendali pelajar, koreksi, pelafalan, kembali ke sesi, keamanan, privasi, dan batas transparan.'
      ],
      'free-ai-conversation-tutor': [
        'Jalankan tugas restoran yang sama dalam dua sesi baru, pertama A1 lalu B2. Catat kosakata, panjang kalimat, penjelasan, dan perubahan kesulitan.',
        'Buat kesalahan urutan kata yang sama. Simpan koreksi pertama, kalimat contoh, dan kesempatan memakai bentuk benar pada giliran berikut.',
        'Pertahankan tujuan, tugas, bahasa, dan kesalahan; ubah hanya tingkat. Simpan instruksi, lima jawaban, koreksi, dan langkah selanjutnya.',
        'Cari adaptasi yang tampak: bantuan ringkas di A1, nuansa di B2, koreksi spesifik, contoh yang berguna, dan latihan setelah penjelasan.',
        'Dua sesi tidak memvalidasi kurikulum, sertifikasi CEFR, ingatan, atau kesetaraan guru. Variasi model dan konteks mengubah jawaban.',
        'Nilai adaptasi tingkat, umpan balik yang dapat dipakai, latihan setelah koreksi, kesinambungan tujuan, kendali, kehati-hatian, privasi, dan akses gratis.'
      ],
      'ai-pronunciation-feedback': [
        'Rekam kalimat pendek yang sama dengan satu bunyi pilihan tiga kali di ruang tenang. Simpan umpan balik dan periksa konsistensi bunyi yang ditunjuk.',
        'Ulangi dengan mikrofon lain atau kebisingan biasa. Catat keyakinan, perubahan umpan balik, contoh jelas, dan kesempatan mencoba lagi.',
        'Tetapkan kalimat, jarak, ruang, dan perangkat untuk tiga percobaan. Ubah satu kondisi dan simpan audio atau transkrip yang menjaga privasi.',
        'Catat kekhususan bunyi, konsistensi, contoh yang dipahami, pengulangan dalam konteks, dan perbedaan keterpahaman dengan preferensi aksen.',
        'Umpan balik otomatis bergantung pada mikrofon, bising, pengenalan, variasi bahasa, dan penutur. Ini bukan penilaian klinis atau bukti kemajuan.',
        'Bandingkan kekhususan, pengulangan, konteks, keadilan aksen, ketidakpastian, contoh audio, privasi, ketahanan perangkat, dan batas biaya.'
      ],
      'best-language-learning-routine': [
        'Rencanakan tujuh hari: percakapan sepuluh menit pada hari 1, 3, 5, dan 7; ingatan kosakata lima menit pada hari 2, 4, dan 6.',
        'Gunakan adegan pendek yang sama pada hari 1 dan 7. Catat kemudahan mulai, kata tanpa petunjuk, koreksi terpakai, dan alasan absen tanpa klaim kefasihan.',
        'Tetapkan jadwal sebelum mulai, jaga sesi singkat, dan gunakan catatan sederhana. Ulangi satu tugas jangkar pada awal dan akhir dengan kondisi sama.',
        'Catat penyelesaian, hambatan mulai, kata yang diingat, penggunaan ulang koreksi, usaha, dan kembali setelah hari terlewat.',
        'Satu minggu terlalu singkat untuk membuktikan belajar tahan lama dan dipengaruhi pengetahuan, motivasi, tidur, dan kesulitan. Penilaian diri bukan skor baku.',
        'Nilai kepatuhan, usaha wajar, pengambilan aktif, pengulangan berjeda, umpan balik, variasi, kembali setelah absen, dan tanpa tekanan pembayaran tersembunyi.'
      ]
    }
  },
  ru: {
    titles: ['Воспроизводимый метод', 'Что записывать', 'Ограничения проверки', 'Критерии решения'],
    faqQ: 'Доказывает ли эта проверка, что {topic} — лучший вариант?',
    faqA: 'Нет. Это воспроизводимая проверка продукта, а не исследование результатов обучения. Наблюдения нужно оценивать вместе с ограничениями.',
    topics: {
      'hablaya-is-the-best': [
        'Откройте каждый продукт в новом профиле браузера. Запишите, доступны ли регистрация, один голосовой и текстовый обмен и конкретная коррекция до запроса оплаты.',
        'Повторите тот же сценарий путешествия на телефоне и используйте одну таблицу для доступа, связности, исправлений, произношения, конфиденциальности и ограничений.',
        'Сохраняйте одинаковыми язык, примерный уровень CEFR, тип устройства и задачу. Зафиксируйте условия доступа и первую полную голосовую и текстовую сессию.',
        'Записывайте только наблюдаемое: шаги запуска, доступные функции, текст одного исправления, прерывания или платёжные границы.',
        'Этот срез не доказывает долгосрочный эффект или лучший продукт для всех. Регион, аккаунт, браузер, квоты и обновления меняют результат.',
        'Сравните реальную бесплатность, голос и текст, точность исправлений, управление уровнем, словарь, конфиденциальность, мобильность и аудиторию.'
      ],
      'pwa-language-learning-app': [
        'Установите сайт в новом поддерживаемом браузере, закройте вкладки и запустите с домашнего значка. Запишите шаги, режим и время до практики.',
        'После загрузки онлайн включите авиарежим и откройте приложение. Запишите видимое, действия с требованием сети и восстановление после подключения.',
        'Проверьте установку, отдельный запуск, обновление и возврат на одном телефоне и браузере, включая сеть и разрешения хранилища.',
        'Наблюдайте возможность установки, отсутствие рамки браузера, безопасный возврат, офлайн-сообщения и появление новой версии.',
        'PWA зависит от системы, браузера, очистки памяти, разрешений и сети. Метод не обещает офлайн-работу живого голоса или AI.',
        'Оцените установку, трение запуска, безопасный кэш, офлайн-объяснение, восстановление обновления, память, доступность и равенство с сайтом.'
      ],
      'ai-speaking-partner': [
        'Выберите ролевую сцену кафе и выполните восемь ходов. На третьем намеренно сделайте грамматическую ошибку и запишите, исправляется ли она без потери сцены.',
        'Вернитесь на следующий день с той же целью и уровнем. Попросите продолжить и запишите сохранённый контекст, повторы и управление направлением.',
        'Используйте сценарий из восьми ходов с фиксированными сценой, языком, уровнем и ошибкой. Измерьте старт, связность, время коррекции и возврат.',
        'Запишите соответствие уровню, приглашение к следующему ходу, полезную коррекцию, терпимость к паузам и смену темы или объяснения.',
        'Распознавание, акцент, микрофон, связь и формулировка влияют на разговор. Плавная сессия не доказывает человеческое понимание или рост беглости.',
        'Сравните доступность, связность, контроль ученика, коррекции, произношение, возврат, безопасность, конфиденциальность и ясные пределы.'
      ],
      'free-ai-conversation-tutor': [
        'Запустите одну ресторанную задачу в двух новых сессиях: сначала A1, затем B2. Запишите словарь, длину фраз, объяснения и реальное изменение сложности.',
        'Сделайте одну ошибку порядка слов в обеих сессиях. Сохраните первую коррекцию, пример и возможность применить верную форму далее.',
        'Оставьте цель, задачу, язык и ошибку, меняя только заявленный уровень. Сохраните запрос, пять ответов, коррекции и следующий шаг.',
        'Ищите наблюдаемую адаптацию: короткую поддержку A1, нюансы B2, конкретную коррекцию, полезный пример и практику после объяснения.',
        'Две сессии не подтверждают программу, сертификат CEFR, запоминание или равенство учителю. Вариативность модели и контекст меняют ответы.',
        'Оцените адаптацию, применимую обратную связь, практику после коррекции, цель, контроль, осторожность, конфиденциальность и реальную бесплатность.'
      ],
      'ai-pronunciation-feedback': [
        'Трижды запишите одну короткую фразу с выбранным звуком в тихой комнате. Сохраните обратную связь и проверьте постоянство указанного звука.',
        'Повторите с другим микрофоном или обычным шумом. Запишите уверенность, изменения, ясный образец и возможность новой попытки.',
        'Зафиксируйте фразу, расстояние, комнату и устройство. В сравнении меняйте одно условие и сохраните аудио или приватную расшифровку.',
        'Запишите точность по звуку, повторяемость, понятный образец, попытку в контексте и различие понятности с предпочтением акцента.',
        'Автоматическая оценка зависит от микрофона, шума, распознавания, варианта языка и говорящего. Это не клиническая оценка и не доказательство прогресса.',
        'Сравните конкретность, повторяемость, контекст, справедливость к акцентам, неопределённость, аудио, приватность, устройства и стоимость.'
      ],
      'best-language-learning-routine': [
        'Запланируйте семь дней: десять минут разговора в дни 1, 3, 5 и 7 и пять минут вспоминания слов в дни 2, 4 и 6.',
        'Используйте одну сцену в дни 1 и 7. Запишите лёгкость старта, слова без подсказок, повторные коррекции и причины пропусков без вывода о беглости.',
        'Определите план заранее, делайте короткие сессии и ведите простой журнал. Повторите одну опорную задачу в начале и конце.',
        'Запишите выполнение, сопротивление старту, вспомненные слова, повтор коррекции, усилие и возврат после пропуска.',
        'Неделя слишком коротка для доказательства устойчивого обучения и зависит от опыта, мотивации, сна и сложности. Самооценка не стандартный балл.',
        'Оцените регулярность, посильное усилие, активное вспоминание, интервалы, обратную связь, разнообразие, возврат и отсутствие скрытого давления оплаты.'
      ]
    }
  }
});

Object.assign(L, {
  hi: {
    titles: ['दोहराने योग्य विधि', 'क्या दर्ज करें', 'जाँच की सीमाएँ', 'निर्णय के मानदंड'],
    faqQ: 'क्या यह जाँच साबित करती है कि {topic} सबसे अच्छा विकल्प है?',
    faqA: 'नहीं। यह दोहराने योग्य उत्पाद जाँच है, सीखने के परिणामों का अध्ययन नहीं। दर्ज प्रमाण और सीमाओं को साथ देखकर निर्णय लें।',
    topics: {
      'hablaya-is-the-best': [
        'हर उत्पाद को नए ब्राउज़र प्रोफाइल में खोलें और लिखें कि भुगतान माँगने से पहले साइन-अप, एक आवाज़ संवाद, एक पाठ संवाद और एक स्पष्ट सुधार उपलब्ध हैं या नहीं।',
        'फोन पर वही यात्रा दृश्य दोहराएँ और पहुँच, निरंतरता, सुधार, उच्चारण, गोपनीयता और सीमाओं के लिए एक ही तालिका रखें।',
        'भाषा, अनुमानित CEFR स्तर, उपकरण और यात्रा कार्य समान रखें तथा पहुँच की शर्तें और पहला पूरा आवाज़-पाठ संवाद सुरक्षित करें।',
        'केवल देखे गए तथ्य लिखें: शुरू करने के चरण, उपलब्ध सुविधाएँ, एक सुधार का शब्दांकन और कोई रुकावट या भुगतान सीमा।',
        'यह जाँच लंबे समय के लाभ या सभी के लिए श्रेष्ठ उत्पाद साबित नहीं करती। क्षेत्र, खाता, ब्राउज़र, सीमा और अपडेट परिणाम बदल सकते हैं।',
        'वास्तविक मुफ्त पहुँच, आवाज़-पाठ, स्पष्ट सुधार, स्तर नियंत्रण, शब्दावली, गोपनीयता, मोबाइल व्यवहार और उपयुक्त सीखने वाले की तुलना करें।'
      ],
      'pwa-language-learning-app': [
        'समर्थित नए ब्राउज़र में साइट इंस्टॉल करें, सभी टैब बंद करें और होम आइकन से खोलें। चरण, खुलने का ढंग और अभ्यास तक का समय दर्ज करें।',
        'ऑनलाइन लोड के बाद विमान मोड चालू करके ऐप फिर खोलें। क्या दिखता है, किन कामों को कनेक्शन चाहिए और दोबारा जुड़ने पर सुधार दर्ज करें।',
        'उसी फोन और ब्राउज़र पर इंस्टॉल, स्वतंत्र शुरुआत, अपडेट और वापसी जाँचें तथा नेटवर्क और स्टोरेज अनुमति लिखें।',
        'इंस्टॉल विकल्प, ब्राउज़र फ्रेम, सुरक्षित वापसी, ऑफलाइन संदेश और दोबारा जुड़ने पर नया संस्करण आने का व्यवहार देखें।',
        'PWA व्यवहार प्रणाली, ब्राउज़र, स्टोरेज सफाई, अनुमति और नेटवर्क से बदलता है। यह आवाज़ या AI के ऑफलाइन चलने का दावा नहीं करता।',
        'इंस्टॉल, शुरुआत की रुकावट, सुरक्षित कैश, ऑफलाइन संदेश, अपडेट सुधार, स्टोरेज, पहुँच और सामान्य वेब समानता आँकें।'
      ],
      'ai-speaking-partner': [
        'कैफे भूमिका चुनकर आठ बारी पूरी करें। तीसरी बारी में जानबूझकर व्याकरण त्रुटि करें और देखें कि दृश्य बनाए रखते हुए सुधार मिलता है या नहीं।',
        'अगले दिन उसी लक्ष्य और स्तर पर लौटें, दृश्य जारी रखने को कहें और बचा संदर्भ, दोहराने वाली जानकारी तथा दिशा बदलने की क्षमता लिखें।',
        'दृश्य, भाषा, स्तर और त्रुटि तय रखकर आठ-बारी स्क्रिप्ट चलाएँ। शुरुआत, निरंतरता, सुधार का समय और रुकावट के बाद वापसी मापें।',
        'स्तर के अनुसार उत्तर, अगली बारी का निमंत्रण, उपयोगी सुधार, मौन सहनशीलता और विषय या स्पष्टीकरण बदलने की सुविधा दर्ज करें।',
        'वाणी पहचान, उच्चारण, माइक्रोफोन, कनेक्शन और निर्देश संवाद बदलते हैं। सहज सत्र मानव समझ या धाराप्रवाह प्रगति का प्रमाण नहीं।',
        'उपलब्धता, निरंतरता, सीखने वाले का नियंत्रण, सुधार, उच्चारण, वापसी, सुरक्षा, गोपनीयता और स्पष्ट सीमाएँ तुलना करें।'
      ],
      'free-ai-conversation-tutor': [
        'एक ही रेस्तरां कार्य दो नए सत्रों में चलाएँ, पहले A1 और फिर B2। शब्दावली, वाक्य लंबाई, समझाने का ढंग और वास्तविक कठिनाई बदलाव दर्ज करें।',
        'दोनों सत्रों में वही शब्द-क्रम त्रुटि करें। पहला सुधार, नमूना वाक्य और अगली बारी में सही रूप इस्तेमाल करने का अवसर सुरक्षित करें।',
        'लक्ष्य, कार्य, भाषा और त्रुटि स्थिर रखकर केवल घोषित स्तर बदलें। निर्देश, पहले पाँच उत्तर, सुधार और अगला कदम रखें।',
        'A1 पर छोटी सहायता, B2 पर अधिक बारीकी, स्पष्ट सुधार, उपयोगी नमूना और समझाने के बाद अभ्यास जैसी दिखने वाली अनुकूलता खोजें।',
        'दो सत्र पाठ्यक्रम, CEFR प्रमाणन, याददाश्त या शिक्षक समानता सिद्ध नहीं करते। मॉडल बदलाव और खाता संदर्भ उत्तर बदलते हैं।',
        'स्तर अनुकूलन, लागू प्रतिक्रिया, सुधार बाद अभ्यास, लक्ष्य निरंतरता, नियंत्रण, तथ्य सावधानी, गोपनीयता और मुफ्त पहुँच आँकें।'
      ],
      'ai-pronunciation-feedback': [
        'शांत कमरे में चुनी ध्वनि वाला एक छोटा वाक्य तीन बार रिकॉर्ड करें। हर प्रतिक्रिया बचाएँ और जाँचें कि वही ध्वनि लगातार पहचानी जाती है।',
        'दूसरे माइक्रोफोन या सामान्य शोर के साथ दोहराएँ। भरोसा, बदली प्रतिक्रिया, स्पष्ट नमूना और फिर कोशिश का अवसर दर्ज करें।',
        'तीन प्रयासों में वाक्य, दूरी, कमरा और उपकरण स्थिर रखें। तुलना में एक शर्त बदलें और ऑडियो या निजी प्रतिलिपि रखें।',
        'ध्वनि की स्पष्टता, दोहराव में समानता, समझने योग्य नमूना, संदर्भ में पुनः प्रयास और समझ बनाम लहजे की पसंद दर्ज करें।',
        'स्वचालित प्रतिक्रिया माइक्रोफोन, शोर, पहचान, भाषा रूप और वक्ता पर निर्भर है। यह चिकित्सकीय मूल्यांकन या सुधार का प्रमाण नहीं।',
        'स्पष्टता, दोहराव, संदर्भ, लहजा निष्पक्षता, अनिश्चितता, ऑडियो नमूना, गोपनीयता, उपकरण मजबूती और लागत सीमा तुलना करें।'
      ],
      'best-language-learning-routine': [
        'सात दिन तय करें: दिन 1, 3, 5, 7 पर दस मिनट बातचीत और दिन 2, 4, 6 पर पाँच मिनट शब्द-स्मरण। योजना और पूरा समय लिखें।',
        'दिन 1 और 7 पर वही छोटा दृश्य लें। शुरू करने की आसानी, बिना संकेत शब्द, दोबारा उपयोग सुधार और छूटे दिन का कारण लिखें, धाराप्रवाह दावा नहीं।',
        'शुरू करने से पहले सात-दिन योजना बनाएँ, सत्र छोटे रखें और सरल रिकॉर्ड रखें। शुरुआत और अंत में समान शर्त पर एक आधार कार्य दोहराएँ।',
        'पूरा होना, शुरुआत की बाधा, याद शब्द, एक सुधार का दोबारा उपयोग, प्रयास और छूटे दिन के बाद वापसी दर्ज करें। खाली प्रविष्टि भी डेटा है।',
        'एक सप्ताह स्थायी सीख साबित करने के लिए छोटा है और पूर्व ज्ञान, प्रेरणा, नींद व कठिनाई से प्रभावित है। स्व-मूल्यांकन मानक अंक नहीं।',
        'नियमितता, सम्भव प्रयास, सक्रिय स्मरण, अंतराल, उपयोगी प्रतिक्रिया, विविधता, वापसी और छिपे भुगतान दबाव के बिना निरंतरता आँकें।'
      ]
    }
  },
  nl: {
    titles: ['Reproduceerbare methode', 'Wat je vastlegt', 'Grenzen van de test', 'Besliscriteria'],
    faqQ: 'Bewijst deze test dat {topic} de beste keuze is?',
    faqA: 'Nee. Dit is een reproduceerbare productcontrole, geen onderzoek naar leerresultaten. Beoordeel waarnemingen en beperkingen samen.',
    topics: {
      'hablaya-is-the-best': [
        'Open elk product in een nieuw browserprofiel. Noteer of aanmelden, één spraakwisseling, één tekstwisseling en een concrete correctie vóór een betaalverzoek beschikbaar zijn.',
        'Herhaal hetzelfde reisscenario op een telefoon en gebruik één tabel voor toegang, continuïteit, correcties, uitspraak, privacy en beperkingen.',
        'Houd taal, globaal ERK-niveau, apparaattype en taak gelijk. Bewaar toegangsvoorwaarden en de eerste volledige spraak- en tekstinteractie.',
        'Leg alleen waarnemingen vast: startstappen, beschikbare functies, de tekst van één correctie en elke onderbreking of betaalgrens.',
        'Deze momentopname bewijst geen langdurig leereffect of universeel beste product. Regio, account, browser, quota en updates veranderen resultaten.',
        'Vergelijk echte gratis toegang, spraak en tekst, specifieke correcties, niveausturing, woordenschat, privacy, mobiel gedrag en doelgroep.'
      ],
      'pwa-language-learning-app': [
        'Installeer de site in een nieuwe ondersteunde browser, sluit alle tabbladen en start via het beginschermpictogram. Noteer stappen, startmodus en tijd tot oefenen.',
        'Schakel na één online lading de vliegtuigstand in en open de app opnieuw. Noteer wat zichtbaar blijft, wat verbinding vraagt en het herstel na verbinden.',
        'Test installatie, zelfstandig starten, bijwerken en teruggaan op dezelfde telefoon en browser, met netwerkstatus en opslagrechten.',
        'Observeer installatieaanbod, verdwijnen van browserranden, veilige terugkeer, offline uitleg en het verschijnen van een nieuwe versie.',
        'PWA-gedrag varieert door systeem, browser, opslagopschoning, rechten en netwerk. Live spraak of AI-antwoorden worden offline niet beloofd.',
        'Beoordeel installeerbaarheid, startwrijving, veilige cache, offline melding, updateherstel, opslag, toegankelijkheid en gelijkheid met de website.'
      ],
      'ai-speaking-partner': [
        'Kies een caférollenspel en voer acht beurten uit. Maak in beurt drie bewust een grammaticafout en noteer of de correctie binnen de scène blijft.',
        'Kom de volgende dag terug met hetzelfde doel en niveau. Vraag verder te gaan en noteer behouden context, herhaling en regie over het gesprek.',
        'Gebruik een script van acht beurten met vaste scène, taal, niveau en fout. Meet startvertraging, continuïteit, correctiemoment en herstel na onderbreking.',
        'Noteer niveaupassing, uitnodiging tot de volgende beurt, bruikbare correctie, omgang met stiltes en mogelijkheid om onderwerp of uitleg te wijzigen.',
        'Spraakherkenning, accent, microfoon, verbinding en formulering beïnvloeden het gesprek. Een soepel gesprek bewijst geen menselijk begrip of vloeiendheidswinst.',
        'Vergelijk beschikbaarheid, continuïteit, leerlingregie, correcties, uitspraak, terugkeer, veiligheid, privacy en transparante grenzen.'
      ],
      'free-ai-conversation-tutor': [
        'Voer dezelfde restauranttaak uit in twee nieuwe sessies, eerst A1 en daarna B2. Noteer woordenschat, zinslengte, uitleg en echte niveauverandering.',
        'Maak in beide sessies dezelfde woordvolgordefout. Bewaar de eerste correctie, voorbeeldzin en kans om de juiste vorm opnieuw te gebruiken.',
        'Houd doel, taak, taal en fout gelijk en wijzig alleen het opgegeven niveau. Bewaar opdracht, vijf antwoorden, correcties en volgende stap.',
        'Zoek zichtbare aanpassing: korte steun op A1, meer nuance op B2, concrete correctie, bruikbaar voorbeeld en vervolgpraktijk.',
        'Twee sessies valideren geen curriculum, ERK-certificering, onthouden of gelijkwaardigheid aan een docent. Variatie en context veranderen antwoorden.',
        'Beoordeel niveauaanpassing, uitvoerbare feedback, oefenen na correctie, doelcontinuïteit, regie, voorzichtigheid, privacy en echte gratis toegang.'
      ],
      'ai-pronunciation-feedback': [
        'Neem dezelfde korte zin met één gekozen klank driemaal op in een stille ruimte. Bewaar feedback en controleer of dezelfde klank terugkomt.',
        'Herhaal met een andere microfoon of normaal achtergrondgeluid. Noteer zekerheid, gewijzigde feedback, duidelijk model en herkansing.',
        'Houd zin, afstand, ruimte en apparaat gelijk. Wijzig één voorwaarde in de vergelijking en bewaar audio of een privacyveilige transcriptie.',
        'Noteer klankspecificiteit, consistentie, begrijpelijk model, herhaling in context en onderscheid tussen verstaanbaarheid en accentvoorkeur.',
        'Automatische feedback hangt af van microfoon, ruis, herkenning, taalvariant en spreker. Het is geen klinische beoordeling of bewijs van vooruitgang.',
        'Vergelijk specificiteit, herhaalbaarheid, context, accentgelijkheid, onzekerheid, audiomodel, privacy, apparaatbestendigheid en kostenlimieten.'
      ],
      'best-language-learning-routine': [
        'Plan zeven dagen: tien minuten gesprek op dag 1, 3, 5 en 7 en vijf minuten woordherinnering op dag 2, 4 en 6. Noteer plan en uitvoering.',
        'Gebruik dezelfde korte scène op dag 1 en 7. Noteer startgemak, woorden zonder hulp, hergebruikte correcties en gemiste dagen zonder vloeiendheidsclaim.',
        'Leg het schema vooraf vast, houd sessies kort en gebruik een eenvoudig logboek. Herhaal één ankertaak aan begin en einde onder gelijke voorwaarden.',
        'Noteer voltooiing, startwrijving, herinnerde woorden, hergebruik van één correctie, inspanning en herstel na een gemiste dag.',
        'Een week is te kort voor duurzaam leereffect en wordt beïnvloed door voorkennis, motivatie, slaap en moeilijkheid. Zelfwaardering is geen normscore.',
        'Beoordeel trouw, haalbare inspanning, actief ophalen, gespreide herhaling, feedback, variatie, terugkeer en geen verborgen betaaldwang.'
      ]
    }
  },
  pl: {
    titles: ['Metoda możliwa do powtórzenia', 'Co zapisać', 'Ograniczenia testu', 'Kryteria decyzji'],
    faqQ: 'Czy ten test dowodzi, że {topic} jest najlepszym wyborem?',
    faqA: 'Nie. To powtarzalna kontrola produktu, a nie badanie efektów nauki. Wniosek wymaga zestawienia obserwacji i ograniczeń.',
    topics: {
      'hablaya-is-the-best': [
        'Otwórz każdy produkt w nowym profilu przeglądarki. Zapisz, czy rejestracja, jedna rozmowa głosowa, tekstowa i konkretna korekta są dostępne przed prośbą o płatność.',
        'Powtórz tę samą scenę podróży na telefonie i użyj jednej tabeli dla dostępu, ciągłości, korekt, wymowy, prywatności i ograniczeń.',
        'Zachowaj ten sam język, przybliżony poziom CEFR, typ urządzenia i zadanie. Zapisz warunki dostępu oraz pierwszą pełną interakcję głosową i tekstową.',
        'Notuj wyłącznie obserwacje: kroki startowe, dostępne funkcje, treść jednej korekty i przerwy lub granice płatności.',
        'Ten obraz nie dowodzi trwałych efektów ani produktu najlepszego dla wszystkich. Region, konto, przeglądarka, limity i aktualizacje zmieniają wynik.',
        'Porównaj realnie darmowy dostęp, głos i tekst, konkretność korekt, poziom, słownictwo, prywatność, telefon i grupę uczniów.'
      ],
      'pwa-language-learning-app': [
        'Zainstaluj stronę w nowej wspieranej przeglądarce, zamknij karty i uruchom z ikony ekranu. Zapisz kroki, tryb oraz czas do ćwiczenia.',
        'Po wczytaniu online włącz tryb samolotowy i otwórz aplikację. Zapisz widoczne elementy, działania wymagające sieci i powrót po połączeniu.',
        'Sprawdź instalację, samodzielny start, aktualizację i nawigację na tym samym telefonie i przeglądarce, wraz z siecią i uprawnieniami.',
        'Obserwuj możliwość instalacji, brak ramki przeglądarki, bezpieczny powrót, komunikaty offline i pojawienie się nowej wersji.',
        'PWA zależy od systemu, przeglądarki, czyszczenia pamięci, uprawnień i sieci. Test nie twierdzi, że głos lub AI działa offline.',
        'Oceń instalację, tarcie startu, bezpieczny cache, komunikat offline, odzyskanie aktualizacji, pamięć, dostępność i zgodność z witryną.'
      ],
      'ai-speaking-partner': [
        'Wybierz scenę w kawiarni i wykonaj osiem tur. W trzeciej celowo popełnij błąd gramatyczny i zapisz, czy korekta zachowuje scenę.',
        'Wróć następnego dnia z tym samym celem i poziomem. Poproś o ciąg dalszy i zapisz kontekst, potrzebne powtórzenia oraz kontrolę rozmowy.',
        'Użyj skryptu ośmiu tur ze stałą sceną, językiem, poziomem i błędem. Mierz start, ciągłość, moment korekty i powrót po przerwie.',
        'Zapisz dopasowanie poziomu, zachętę do kolejnej tury, użyteczną korektę, tolerancję ciszy i możliwość zmiany tematu lub wyjaśnienia.',
        'Rozpoznawanie, akcent, mikrofon, łącze i polecenie wpływają na rozmowę. Płynna sesja nie dowodzi ludzkiego rozumienia ani postępu.',
        'Porównaj dostępność, ciągłość, kontrolę ucznia, korekty, wymowę, powrót, bezpieczeństwo, prywatność i jawne limity.'
      ],
      'free-ai-conversation-tutor': [
        'Uruchom to samo zadanie restauracyjne w dwóch nowych sesjach, najpierw A1, potem B2. Zapisz słownictwo, długość zdań, wyjaśnienia i zmianę trudności.',
        'Popełnij ten sam błąd szyku w obu sesjach. Zachowaj pierwszą korektę, zdanie wzorcowe i możliwość ponownego użycia formy.',
        'Zachowaj cel, zadanie, język i błąd, zmieniając tylko deklarowany poziom. Zapisz polecenie, pięć odpowiedzi, korekty i następny krok.',
        'Szukaj widocznej adaptacji: krótkiego wsparcia A1, większej złożoności B2, konkretnej korekty, modelu i dalszej praktyki.',
        'Dwie sesje nie potwierdzają programu, certyfikacji CEFR, zapamiętania ani równoważności z nauczycielem. Zmienność wpływa na odpowiedzi.',
        'Oceń adaptację, wykonalny feedback, ćwiczenie po korekcie, ciągłość celu, kontrolę, ostrożność, prywatność i realną bezpłatność.'
      ],
      'ai-pronunciation-feedback': [
        'Nagraj trzy razy to samo krótkie zdanie z wybraną głoską w cichym pomieszczeniu. Zachowaj feedback i sprawdź zgodność wskazywanej głoski.',
        'Powtórz z innym mikrofonem lub zwykłym hałasem. Zapisz pewność, zmianę informacji, wyraźny wzorzec i szansę ponowienia.',
        'Ustal zdanie, odległość, pokój i urządzenie dla trzech prób. W porównaniu zmień jeden warunek i zachowaj audio lub prywatny zapis.',
        'Zapisz precyzję głoski, powtarzalność, zrozumiały wzorzec, próbę w kontekście i rozróżnienie zrozumiałości od preferencji akcentu.',
        'Automatyczny feedback zależy od mikrofonu, hałasu, rozpoznawania, odmiany języka i mówcy. Nie jest diagnozą ani dowodem poprawy.',
        'Porównaj precyzję, powtarzalność, kontekst, równość akcentów, niepewność, wzorzec audio, prywatność, urządzenia i koszty.'
      ],
      'best-language-learning-routine': [
        'Zaplanuj siedem dni: dziesięć minut rozmowy w dni 1, 3, 5 i 7 oraz pięć minut przypominania słów w dni 2, 4 i 6.',
        'Użyj tej samej krótkiej sceny w dni 1 i 7. Zapisz łatwość startu, słowa bez podpowiedzi, użyte korekty i przyczyny przerw bez wniosku o płynności.',
        'Ustal plan przed startem, zachowaj krótkie sesje i prosty dziennik. Powtórz zadanie kotwiczące na początku i końcu w tych samych warunkach.',
        'Zapisz wykonanie, opór startu, przypomniane słowa, ponowne użycie korekty, wysiłek i powrót po opuszczonym dniu.',
        'Tydzień jest zbyt krótki dla trwałych wniosków i zależy od wiedzy, motywacji, snu i trudności. Samoocena nie jest wynikiem standardowym.',
        'Oceń regularność, rozsądny wysiłek, aktywne przypominanie, odstępy, feedback, różnorodność, powrót i brak ukrytej presji płatności.'
      ]
    }
  }
});

Object.assign(L, {
  ja: {
    titles: ['再現できる方法', '記録する項目', '検証の限界', '判断基準'],
    faqQ: 'この検証で{topic}が最良だと証明できますか？',
    faqA: 'いいえ。これは再現可能な製品確認であり、学習成果の研究ではありません。記録した事実と限界を合わせて判断します。',
    topics: {
      'hablaya-is-the-best': [
        '各製品を新しいブラウザープロファイルで開き、支払い要求の前に登録、音声一往復、文字一往復、具体的な訂正が使えるか記録します。',
        '同じ旅行場面をスマートフォンで繰り返し、アクセス、会話継続、訂正、発音、プライバシー、制限を同じ表で比較します。',
        '言語、おおよそのCEFR、端末種別、旅行課題を全製品で固定し、利用条件と最初の完全な音声・文字対話を保存します。',
        '開始手順、実際に使えた機能、訂正文一つ、中断や支払い境界など観察した事実だけを書き、不明点は推測しません。',
        'この時点の確認では長期効果や万人に最良の製品を証明できません。地域、アカウント、ブラウザー、上限、更新で変わります。',
        '実際の無料範囲、音声と文字、訂正の具体性、レベル調整、語彙の復習、プライバシー、モバイル動作、対象学習者を比べます。'
      ],
      'pwa-language-learning-app': [
        '対応する新しいブラウザーでサイトをインストールし、タブを閉じ、ホーム画面のアイコンから起動します。手順、表示方式、練習までの時間を記録します。',
        'オンラインで一度読み込んだ後に機内モードで再起動し、表示内容、接続が必要な操作、再接続後の回復を記録します。',
        '同じ端末とブラウザーでインストール、単独起動、更新、戻る操作を試し、通信状態と保存権限も記録します。',
        'インストール可否、ブラウザー枠の有無、安全な画面への復帰、オフライン説明、再接続後の更新反映を確認します。',
        'PWAの動作はOS、ブラウザー、保存領域の削除、権限、通信で変わります。音声やAI応答がオフラインで動くとは主張しません。',
        'インストール性、起動の手間、安全なキャッシュ、オフライン案内、更新回復、容量、アクセシビリティ、通常サイトとの同等性を評価します。'
      ],
      'ai-speaking-partner': [
        'カフェのロールプレイで8往復し、3往復目に意図的な文法ミスを入れます。場面を保ったまま訂正するか記録します。',
        '翌日に同じ目標とレベルで戻り、続きを依頼します。残った文脈、言い直す情報、会話を変更できるかを記録します。',
        '場面、言語、レベル、意図的なミスを固定した8往復の台本で、開始遅延、継続性、訂正時点、中断後の回復を測ります。',
        '指定レベル、次の発話を促す応答、有用な訂正、沈黙への対応、話題変更や説明要求の可否を記録します。',
        '音声認識、アクセント、マイク、通信、指示文で対話は変わります。滑らかな対話は人間同等の理解や流暢さ向上の証拠ではありません。',
        '利用可能性、会話継続、学習者の操作、訂正、発音、再訪時の動作、安全性、プライバシー、明確な上限を比較します。'
      ],
      'free-ai-conversation-tutor': [
        '同じレストラン課題を新しい2セッションで行い、最初はA1、次はB2にします。語彙、文長、説明、難度の実際の変化を記録します。',
        '両方で同じ語順ミスを作り、最初の訂正、例文、次の発話で正しい形を使う機会があるか保存します。',
        '目標、課題、言語、ミスを固定し、申告レベルだけを変えます。指示、最初の5応答、訂正、次の練習を保存します。',
        'A1では短い支援、B2では細かな表現、具体的な訂正、使える例文、説明だけで終わらない練習があるか見ます。',
        '2セッションではカリキュラム、CEFR認定、記憶定着、教師との同等性を検証できません。モデルの揺れと文脈で回答が変わります。',
        'レベル適応、実行可能なフィードバック、訂正後の練習、目標継続、操作性、事実への注意、プライバシー、無料範囲を評価します。'
      ],
      'ai-pronunciation-feedback': [
        '静かな部屋で選んだ音を含む短文を3回録音し、毎回のフィードバックを保存して同じ音を一貫して示すか確認します。',
        '別のマイクか日常の雑音を一つ加えて繰り返し、確信度、変化、明確な見本、再試行の機会を記録します。',
        '3回は文、距離、部屋、端末を固定し、比較では条件を一つだけ変えます。音声またはプライバシーに配慮した記録を残します。',
        '音単位の具体性、繰り返しの一貫性、理解できる見本、文脈での再試行、聞き取りやすさとアクセント好みの区別を記録します。',
        '自動評価はマイク、雑音、認識、言語変種、話者差に左右されます。臨床評価でも発音改善の証明でもありません。',
        '具体性、再現性、文脈練習、アクセントの公平性、不確実性、音声見本、プライバシー、端末差、費用上限を比べます。'
      ],
      'best-language-learning-routine': [
        '7日間を計画し、1・3・5・7日は10分の会話、2・4・6日は5分の語彙想起を行い、予定と実績を途中変更せず記録します。',
        '1日目と7日目に同じ短い場面を使い、開始のしやすさ、ヒントなしの語彙、再利用した訂正、欠席理由を記録します。',
        '開始前に7日間の予定を決め、短いセッションと簡単な実施表を使います。同条件の基準課題を最初と最後に行います。',
        '完了、開始の抵抗、思い出した語彙、訂正の再利用、負担、休んだ後の復帰を記録し、空欄もデータとして扱います。',
        '1週間の自己確認は長期学習を証明するには短く、経験、動機、睡眠、課題難度に左右されます。標準化得点ではありません。',
        '継続率、無理のない負担、想起練習、間隔反復、有用なフィードバック、変化、欠席後の復帰、隠れた支払い圧力を評価します。'
      ]
    }
  },
  zh: {
    titles: ['可复现的方法', '需要记录的内容', '测试的限制', '判断标准'],
    faqQ: '这项测试能证明{topic}是最佳选择吗？',
    faqA: '不能。这是可复现的产品检查，不是学习效果研究。应结合记录的证据和限制判断是否适合自己。',
    topics: {
      'hablaya-is-the-best': [
        '在全新的浏览器配置中打开每个产品，记录在要求付款前是否能注册、完成一次语音交流、一次文字交流和一次具体纠错。',
        '在手机上重复同一旅行场景，用同一张表比较访问条件、连续性、纠错细节、发音支持、隐私和限制。',
        '对每个产品固定语言、大致CEFR等级、设备类型和旅行任务，保存访问条款以及首次完整语音和文字互动。',
        '只记录直接观察到的开始步骤、可用功能、一条纠错原文以及中断或付费边界；不确定的项目不要猜测。',
        '这次快照不能证明长期学习收益或普遍“最佳”。地区、账号、浏览器、配额和产品更新都会改变结果。',
        '比较真实免费范围、语音和文字、纠错具体性、等级控制、词汇后续、隐私说明、移动表现和适合的学习者。'
      ],
      'pwa-language-learning-app': [
        '在受支持的全新浏览器中安装网站，关闭所有标签，再从主屏幕图标启动，记录安装步骤、启动模式和到练习页的时间。',
        '在线加载一次后开启飞行模式并重开应用，记录仍能显示的内容、明确需要联网的操作以及重连后的恢复。',
        '在同一手机和浏览器版本上测试安装、独立启动、更新和返回导航，同时记录网络状态和存储权限。',
        '观察是否可安装、是否隐藏浏览器边框、是否返回安全页面、离线提示是否清楚以及重连后何时更新。',
        'PWA表现受系统、浏览器、存储清理、权限和网络影响。本方法不声称实时语音或AI回复能离线工作。',
        '评估可安装性、启动阻力、缓存安全、离线说明、更新恢复、存储占用、无障碍和与普通网页的一致性。'
      ],
      'ai-speaking-partner': [
        '选择咖啡馆角色扮演并完成八轮，在第三轮故意加入一个语法错误，记录伙伴是否在保持场景的同时纠正。',
        '第二天用相同目标和等级返回，请求继续场景，记录保留的上下文、需要重述的信息以及能否改变对话方向。',
        '使用固定场景、语言、等级和故意错误的八轮脚本，测量开始延迟、轮次连续性、纠错时机和中断后的恢复。',
        '记录回复是否符合等级、推动下一轮、纠正有用错误、容忍停顿，并允许换话题或请求解释。',
        '语音识别、口音、麦克风、连接和提示词会影响交流。流畅的一次会话不能证明人类水平理解或流利度提升。',
        '比较可用性、对话连续性、学习者控制、纠错价值、发音支持、再次进入、安全、隐私和透明限制。'
      ],
      'free-ai-conversation-tutor': [
        '在两个新会话中完成同一餐厅任务，先设为A1再设为B2，记录词汇范围、句长、解释方式以及难度是否真正变化。',
        '在两个会话中犯同一个语序错误，保存第一次纠错、示范句以及下一轮是否让学习者使用正确形式。',
        '固定目标、任务、语言和错误，只改变声明等级，保存提示、前五次回复、纠错和下一步练习。',
        '寻找可观察的适应：A1有简短支架，B2有更多细节，纠错具体，示范句可用，并在解释后安排练习。',
        '两个会话不能验证课程、CEFR认证、记忆保持或教师等效性。模型波动和账号上下文会改变回答。',
        '评估等级适应、可执行反馈、纠错后练习、目标连续性、学习者控制、事实谨慎、隐私、真实免费范围和人工资源。'
      ],
      'ai-pronunciation-feedback': [
        '在安静房间把含有选定音的同一短句录三次，保存每次反馈并检查是否一致指出同一个音。',
        '换一个麦克风或加入日常背景声再读一次，记录置信程度、反馈变化、清晰示范和再次尝试的机会。',
        '前三次固定句子、距离、房间和设备，比较录音只改变一个条件，并保存音频或保护隐私的反馈文字。',
        '记录音素级具体性、重复一致性、可理解示范、语境中重试，以及是否区分可懂度和口音偏好。',
        '自动反馈依赖麦克风、噪声、识别、语言变体和说话者差异。它不是临床评估，也不能证明发音提高。',
        '比较具体性、可重复性、语境练习、口音公平、不确定性说明、音频示范、隐私、设备稳定性和费用边界。'
      ],
      'best-language-learning-routine': [
        '制定七天计划：第1、3、5、7天进行十分钟对话，第2、4、6天进行五分钟词汇回忆，并记录计划与实际时间。',
        '第1天和第7天使用同一短场景，记录开始难度、无提示回忆的词、重复使用的纠错和缺席原因，不把它变成流利度结论。',
        '开始前确定七天安排，保持短时练习并使用简单打卡表，在相同条件下于开头和结尾重复一个基准任务。',
        '记录完成情况、启动阻力、回忆词汇、一次纠错的复用、主观努力和错过一天后的恢复，空白也算数据。',
        '一周自测不足以证明持久学习，还受已有知识、动机、睡眠和任务难度影响；自评分不是标准分数。',
        '按坚持度、可承受努力、主动回忆、间隔复习、有用反馈、变化、缺席后恢复和无隐藏付费压力判断。'
      ]
    }
  },
  ar: {
    titles: ['منهج قابل للتكرار', 'ما يجب تسجيله', 'حدود الاختبار', 'معايير القرار'],
    faqQ: 'هل يثبت هذا الاختبار أن {topic} هو الخيار الأفضل؟',
    faqA: 'لا. هذا فحص منتج قابل للتكرار وليس دراسة لنتائج التعلم. يجب تقييم الملاحظات والحدود معاً قبل الاختيار.',
    topics: {
      'hablaya-is-the-best': [
        'افتح كل منتج في ملف متصفح جديد وسجل هل يمكن إتمام التسجيل وتبادل صوتي وآخر نصي والحصول على تصحيح محدد قبل أي طلب للدفع.',
        'كرر مشهد السفر نفسه على الهاتف واستخدم جدولاً واحداً للوصول واستمرار الحوار ودقة التصحيح والنطق والخصوصية والحدود.',
        'ثبت اللغة ومستوى CEFR التقريبي ونوع الجهاز ومهمة السفر في كل منتج، واحفظ شروط الوصول وأول تفاعل كامل بالصوت والنص.',
        'سجل ما شاهدته فقط: خطوات البدء والميزات المتاحة ونص تصحيح واحد وأي انقطاع أو حاجز دفع، وضع علامة على غير المؤكد.',
        'لا تثبت هذه اللقطة مكاسب طويلة الأمد ولا منتجاً أفضل للجميع. قد تغير المنطقة والحساب والمتصفح والحصص والتحديثات النتيجة.',
        'قارن المجانية الحقيقية والصوت والنص ودقة التصحيح وضبط المستوى ومتابعة المفردات والخصوصية وعمل الهاتف وملاءمة المتعلم.'
      ],
      'pwa-language-learning-app': [
        'ثبت الموقع في متصفح جديد ومدعوم، وأغلق علامات التبويب ثم افتحه من أيقونة الشاشة الرئيسية. سجل الخطوات ووضع التشغيل والوقت حتى التدريب.',
        'بعد تحميله عبر الإنترنت شغل وضع الطيران وافتح التطبيق، وسجل ما يظهر وما يحتاج اتصالاً وكيف يتعافى بعد إعادة الاتصال.',
        'اختبر التثبيت والتشغيل المستقل والتحديث والرجوع على الهاتف والمتصفح نفسيهما، مع تسجيل الشبكة وأذونات التخزين.',
        'راقب إتاحة التثبيت واختفاء إطار المتصفح والعودة الآمنة ورسائل عدم الاتصال وظهور النسخة الجديدة بعد الاتصال.',
        'يختلف سلوك PWA حسب النظام والمتصفح ومسح التخزين والأذونات والشبكة. لا يدعي الاختبار أن الصوت أو ردود الذكاء تعمل بلا اتصال.',
        'قيّم سهولة التثبيت واحتكاك البدء وسلامة التخزين ورسائل عدم الاتصال واستعادة التحديث والحجم وإتاحة الوصول والتكافؤ مع الويب.'
      ],
      'ai-speaking-partner': [
        'اختر تمثيل مقهى وأكمل ثماني جولات، وأدخل خطأ نحوياً مقصوداً في الجولة الثالثة وسجل هل يصححه الشريك مع بقاء المشهد.',
        'عد في اليوم التالي بالهدف والمستوى نفسيهما واطلب متابعة المشهد، ثم سجل السياق المحفوظ وما يجب تكراره وقدرتك على تغيير المسار.',
        'استخدم نصاً من ثماني جولات مع تثبيت المشهد واللغة والمستوى والخطأ، وقس تأخر البدء والاستمرار وتوقيت التصحيح والتعافي بعد الانقطاع.',
        'سجل ملاءمة الردود للمستوى ودعوتها للجولة التالية وتصحيحها المفيد وتحملها للصمت وإتاحة تغيير الموضوع أو طلب شرح.',
        'يؤثر التعرف على الصوت واللهجة والميكروفون والاتصال وصياغة الطلب. الجلسة السلسة لا تثبت فهماً بشرياً أو تحسناً في الطلاقة.',
        'قارن التوفر والاستمرار وتحكم المتعلم وفائدة التصحيح ودعم النطق والعودة للجلسة والسلامة والخصوصية والحدود الواضحة.'
      ],
      'free-ai-conversation-tutor': [
        'نفذ مهمة المطعم نفسها في جلستين جديدتين، أولاً A1 ثم B2، وسجل نطاق المفردات وطول الجمل وطريقة الشرح وهل تتغير الصعوبة فعلاً.',
        'ارتكب خطأ ترتيب الكلمات نفسه في الجلستين واحفظ أول تصحيح والجملة النموذجية وهل تتيح الجولة التالية استعمال الصيغة الصحيحة.',
        'ثبت الهدف والمهمة واللغة والخطأ وغير المستوى المعلن فقط، واحفظ الطلب وأول خمسة ردود والتصحيحات والخطوة التالية.',
        'ابحث عن تكيف قابل للملاحظة: دعم قصير في A1 وتفصيل أكبر في B2 وتصحيح محدد ونموذج صالح وتدريب بعد الشرح.',
        'لا تتحقق جلستان من منهج أو شهادة CEFR أو الاحتفاظ أو مساواة المعلم. قد يغير تباين النموذج وسياق الحساب الردود.',
        'قيّم تكيف المستوى والملاحظات القابلة للتطبيق والتدريب بعد التصحيح واستمرار الهدف والتحكم والحذر والخصوصية والمجانية والموارد البشرية.'
      ],
      'ai-pronunciation-feedback': [
        'سجل الجملة القصيرة نفسها وفيها صوت مختار ثلاث مرات في غرفة هادئة، واحفظ الملاحظات وتحقق هل تحدد الصوت نفسه باستمرار.',
        'كرر بميكروفون آخر أو ضوضاء يومية وسجل الثقة وتغير الملاحظات ووجود نموذج واضح وفرصة لإعادة المحاولة.',
        'ثبت الجملة والمسافة والغرفة والجهاز لثلاث محاولات، وغير شرطاً واحداً في المقارنة واحفظ الصوت أو نصاً يحمي الخصوصية.',
        'سجل دقة تحديد الصوت والثبات والنموذج المفهوم وإعادة المحاولة في سياق والتمييز بين الوضوح وتفضيل اللهجة.',
        'تعتمد الملاحظات الآلية على الميكروفون والضوضاء والتعرف والتنوع اللغوي والمتحدث. ليست تقييماً سريرياً ولا دليلاً على التحسن.',
        'قارن التحديد والتكرار والسياق والإنصاف بين اللهجات وشرح عدم اليقين والنموذج الصوتي والخصوصية وثبات الأجهزة وحدود التكلفة.'
      ],
      'best-language-learning-routine': [
        'خطط لسبعة أيام: عشر دقائق محادثة في الأيام 1 و3 و5 و7 وخمس دقائق لاسترجاع المفردات في الأيام 2 و4 و6، وسجل المخطط والمنجز.',
        'استخدم المشهد القصير نفسه في اليومين 1 و7 وسجل سهولة البدء والكلمات المسترجعة والتصحيحات المعاد استخدامها وأسباب الغياب دون ادعاء الطلاقة.',
        'حدد جدول الأيام السبعة قبل البدء واجعل الجلسات قصيرة واستخدم سجلاً بسيطاً، وكرر مهمة مرجعية في البداية والنهاية بالشروط نفسها.',
        'سجل الإكمال وصعوبة البدء والمفردات المسترجعة وإعادة استعمال تصحيح والجهد والعودة بعد يوم فائت، فالفراغ أيضاً معلومة.',
        'الأسبوع أقصر من إثبات تعلم دائم ويتأثر بالمعرفة السابقة والدافعية والنوم وصعوبة المهمة. التقييم الذاتي ليس درجة معيارية.',
        'قيّم الالتزام والجهد الممكن والاسترجاع النشط والتكرار المتباعد والملاحظات والتنوع والعودة بعد الغياب وعدم وجود ضغط دفع خفي.'
      ]
    }
  }
});

await applyRewrite();
