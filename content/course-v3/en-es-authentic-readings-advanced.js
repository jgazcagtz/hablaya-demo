function reading(title, genre, purpose, text) {
  return Object.freeze({
    title,
    genre,
    purpose,
    text: String(text || '').trim(),
  });
}

function bilingualPair(en, es) {
  return Object.freeze({
    en: Object.freeze(en),
    es: Object.freeze(es),
  });
}

function freezeReadingMap(source) {
  for (const pair of Object.values(source)) {
    for (const language of ['en', 'es']) {
      for (const record of pair[language]) Object.freeze(record);
      Object.freeze(pair[language]);
    }
    Object.freeze(pair);
  }
  return Object.freeze(source);
}

// Full, committed learner texts for the advanced English-Spanish beta.
// These are editorial assets, not runtime templates. Stable reading IDs remain
// the responsibility of the Course V3 catalog builder.
export const EN_ES_AUTHENTIC_READINGS_ADVANCED = freezeReadingMap({
  'b2-debate': bilingualPair(
    [
      reading(
        'A low-traffic centre: opening statements',
        'town-hall debate transcript',
        'weigh mobility, access, and delivery evidence before stating conditional support',
        `
The moderator opens the town-hall debate with one question: should the city make the central district car-free? Yuki begins with the evidence from an eight-week pilot. Private-car entries fell on three central streets, and the pedestrian count rose near the market. Shop owners reported more people walking past their doors. However, the same pilot lengthened several delivery windows, so she warns the audience against treating one positive measure as the whole result.

The first panelist argues that fewer cars would make the centre safer and more attractive. The second supports that goal but cites reports from two accessibility groups. During the pilot, some passengers could not find a suitable place to be dropped off near essential services. Yuki therefore makes her support conditional: “The proposal is promising, provided accessible transport is designed into it.” She explains that access cannot be added after the traffic rules have already been fixed.

A resident asks why the panel keeps changing the name of the proposal. She distinguishes “car-free,” an absolute label, from “low-traffic,” a more qualified description of the plan. In her formal statement she says, “The evidence indicates that traffic reduction can improve the pedestrian environment.” When the moderator asks for a plainer summary, she adds, “The pilot points to real benefits, but it also shows where safeguards are needed.”

The panel does not recommend abandoning the idea. Instead, it proposes a low-traffic zone with limited delivery hours, accessible drop-off points, and permits for essential journeys. The city would collect pedestrian, delivery, and accessibility data during a second trial. At the end of that period, the council would review the exceptions rather than assume that the first design was final. Yuki closes by naming the trade-off directly: the centre can reduce through-traffic, but only if the plan protects people whose access needs cannot be met on foot.
        `,
      ),
      reading(
        'Decision note after the mobility hearing',
        'municipal policy brief',
        'record a qualified recommendation, its safeguards, and the evidence needed for review',
        `
Decision requested: authorize a second-stage mobility trial in the city centre. The hearing did not support the original proposal in its absolute form. It did support a narrower low-traffic model with safeguards and a fixed review date.

The strongest case for action comes from the fictional eight-week pilot. Vehicle entries declined on three streets, while pedestrian activity increased near the market. Those results suggest that reducing private through-traffic can change how the public uses the centre. They do not, by themselves, show that every street should exclude every car. Delivery firms needed longer time windows, and two accessibility organizations identified missing drop-off access. Any recommendation that omits those findings would overstate the pilot’s success.

The revised option has three operational parts. First, deliveries may enter during published morning and evening windows, with an emergency process for time-sensitive goods. Second, accessible drop-off points must be installed before restrictions begin, not after complaints arise. Third, the city must publish measures for pedestrian movement, delivery reliability, journey exemptions, and reported access failures. The words used to describe the plan should match this design. “Car-free” implies an absolute prohibition; “low-traffic” accurately signals controlled access and explicit exceptions.

Yuki and the other panelists recommend proceeding on that basis. Their support is conditional rather than symbolic. If the access points are not ready, the trial should not start. If delivery reliability falls below the agreed threshold, the hours should be adjusted. If pedestrian benefits disappear when seasonal effects are considered, the council should reconsider the intervention.

The next review will compare competing priorities instead of collapsing them into a single score. A successful trial must reduce unnecessary traffic, preserve practical access, and make trade-offs visible to residents. The council can then decide whether to continue, modify, or end the zone using evidence that reflects the people most affected by it.
        `,
      ),
    ],
    [
      reading(
        'Un centro de tráfico reducido: intervenciones iniciales',
        'transcripción de un debate municipal',
        'ponderar movilidad, accesibilidad y reparto antes de expresar un apoyo condicionado',
        `
La moderadora abre el debate municipal con una pregunta: ¿debe la ciudad convertir el centro en una zona sin coches? Yuki empieza por los datos de un piloto de ocho semanas. La entrada de vehículos privados disminuyó en tres calles céntricas y el recuento peatonal aumentó junto al mercado. Varios comercios observaron más personas ante sus escaparates. Sin embargo, el mismo piloto amplió algunas franjas horarias de reparto, por lo que advierte que un indicador positivo no representa todo el resultado.

El primer panelista sostiene que reducir los coches haría el centro más seguro y atractivo. La segunda comparte ese objetivo, pero cita los informes de dos grupos de accesibilidad. Durante el piloto, algunas personas no encontraron un punto adecuado para bajar del vehículo cerca de servicios esenciales. Por eso, Yuki condiciona su apoyo: «La propuesta es prometedora, siempre que integre transporte accesible». Explica que la accesibilidad no puede añadirse cuando las normas de circulación ya estén cerradas.

Una vecina pregunta por qué el panel cambia el nombre de la propuesta. Yuki distingue «sin coches», una etiqueta absoluta, de «tráfico reducido», que permite excepciones definidas. En su intervención formal afirma: «Las pruebas indican que la reducción del tráfico puede mejorar el entorno peatonal». Cuando la moderadora le pide un resumen más llano, añade: «El piloto apunta a beneficios reales, pero también muestra qué salvaguardas hacen falta».

El panel no recomienda abandonar la idea. Propone una zona de tráfico reducido con horarios de reparto, puntos accesibles para dejar pasajeros y permisos para desplazamientos esenciales. Durante un segundo ensayo, la ciudad recopilaría datos sobre peatones, entregas, accesibilidad y excepciones. Al finalizar, el ayuntamiento revisaría el funcionamiento de las medidas en lugar de considerar definitivo el primer diseño. Yuki cierra nombrando la contrapartida: es posible reducir el tráfico de paso, pero el plan solo será legítimo si protege a quienes no pueden resolver sus necesidades de acceso caminando.
        `,
      ),
      reading(
        'Nota de decisión tras la audiencia de movilidad',
        'informe breve de política municipal',
        'registrar una recomendación matizada, sus salvaguardas y las pruebas necesarias para revisarla',
        `
Decisión solicitada: autorizar una segunda prueba de movilidad en el centro. La audiencia no respaldó la propuesta original en su forma absoluta. Sí apoyó un modelo más limitado de tráfico reducido, acompañado de salvaguardas y una fecha de revisión.

El argumento más sólido procede del piloto ficticio de ocho semanas. La entrada de coches disminuyó en tres calles y la actividad peatonal aumentó junto al mercado. Los resultados sugieren que reducir el tráfico privado de paso puede cambiar el uso del centro. No demuestran que todas las calles deban excluir todos los vehículos. Las empresas de reparto necesitaron plazos más amplios y dos organizaciones de accesibilidad detectaron carencias en los puntos destinados a dejar pasajeros. Una recomendación que omitiera esos datos exageraría el éxito del piloto.

La opción revisada tiene tres componentes. Primero, los repartos podrían entrar en horarios publicados, con un procedimiento para mercancías urgentes. Segundo, los puntos accesibles deben estar instalados antes de iniciar las restricciones. Tercero, la ciudad publicará indicadores de movimiento peatonal, fiabilidad de las entregas, permisos excepcionales y problemas de acceso. El nombre del plan debe corresponder a su diseño. «Sin coches» sugiere una prohibición absoluta; «tráfico reducido» comunica mejor el acceso controlado y las excepciones explícitas.

Yuki y los otros panelistas recomiendan avanzar con esas condiciones. Si los puntos accesibles no están listos, el ensayo no debe comenzar. Si la fiabilidad de los repartos cae por debajo del umbral acordado, habrá que ajustar los horarios. Si el beneficio peatonal desaparece al considerar los efectos estacionales, el ayuntamiento deberá replantear la intervención.

La próxima revisión comparará prioridades contrapuestas sin reducirlas a una sola cifra. El ensayo solo tendrá éxito si disminuye el tráfico innecesario, conserva un acceso práctico y hace visibles las contrapartidas. Con esos datos, el ayuntamiento podrá mantener, modificar o suspender la zona.
        `,
      ),
    ],
  ),

  'b2-negotiation': bilingualPair(
    [
      reading(
        'The twelve-day constraint',
        'supplier negotiation call',
        'exchange concessions on timing, price, and support without losing the launch requirement',
        `
Marta begins the supplier call by confirming the non-negotiable facts. Her company needs 100 units within twelve days, and the approved budget cannot exceed 8,500 units. The vendor’s first offer meets the date but costs 9,200. A second offer costs 8,100, yet delivery would take eighteen days. Marta explains that the cheaper schedule would miss the launch, so price cannot be considered separately from timing.

The vendor asks whether she can reduce the order. Marta declines because all 100 units are allocated, but she opens another area for discussion: the service package. Marta’s stance is firm on launch timing but flexible on the service package. “If you hold the delivery date, we could reduce the support tier,” she says. To make the proposal unmistakable, she restates it in plainer language: “Keep the date and we can take less support.”

They examine what that concession would mean. The original package included two days of on-site assistance. Marta’s team can manage installation if the vendor offers remote support during the first week and a named contact for urgent faults. The vendor calculates the saving and proposes a price of 8,600. Marta notes that it still exceeds the budget ceiling. She contrasts “cheap,” which can sound dismissive, with “cost-effective,” which focuses on value. She then asks for the most cost-effective combination that preserves the twelve-day deadline.

After a short pause, the vendor accepts 8,500 for 100 units delivered in twelve days. Support will be remote rather than on site, with a two-hour response target during launch week. Marta reads the terms back: quantity, date, price, support channel, and response time. The vendor confirms each point.

Before ending the call, both sides agree that the written order will control if any memory of the discussion differs. Neither party receives everything in the first offer, but each protects its main priority. The agreement is workable because the concessions are explicit, measurable, and recorded.
        `,
      ),
      reading(
        'Record of agreed commercial terms',
        'negotiated agreement memorandum',
        'turn a verbal compromise into precise, reviewable commitments',
        `
This memorandum records the commercial terms agreed by Marta’s organization and the vendor. It replaces the two initial alternatives discussed on the call: twelve-day delivery for 9,200 units, and eighteen-day delivery for 8,100.

The vendor will supply 100 units no later than twelve calendar days after confirmation of the order. The total charge is 8,500 units, which is the buyer’s authorized budget ceiling. The price includes delivery and remote launch support. It does not include an on-site technician. During the first seven days after delivery, the vendor will provide a named remote contact and respond to urgent faults within two hours.

The compromise reflects the priorities stated by both parties. Marta could not move the launch date or reduce the quantity. She could, however, accept a narrower service package. The vendor could not provide the fastest schedule at the lower offer while retaining on-site support. Removing travel and on-site staffing allowed the vendor to hold the delivery date at the buyer’s maximum price. The final option is therefore cost-effective rather than merely cheap: it protects the outcome that matters while reducing a service that the buyer can replace internally.

Three points require confirmation in the purchase order. First, “twelve days” means calendar days, not business days. Second, the two-hour support target runs during the published launch-week service window. Third, any expected delay must be reported as soon as it becomes known, together with a recovery plan. Silence will not be treated as acceptance of a later date.

Marta and the vendor will review the written order before signature. If its quantity, timing, price, or support terms differ from this record, they will correct the document rather than rely on an informal understanding. The agreement demonstrates where the parties met halfway: the buyer receives the required timing and price, while the vendor limits the costly part of the service scope.
        `,
      ),
    ],
    [
      reading(
        'La condición de los doce días',
        'llamada de negociación con un proveedor',
        'intercambiar concesiones sobre plazo, precio y soporte sin perder la fecha de lanzamiento',
        `
Marta empieza la llamada confirmando los datos que no puede modificar. Su empresa necesita 100 unidades en doce días y el presupuesto aprobado no puede superar las 8.500 unidades. La primera oferta del proveedor cumple el plazo, pero cuesta 9.200. La segunda cuesta 8.100, aunque la entrega tardaría dieciocho días. Marta explica que el calendario más económico no sirve para el lanzamiento; por tanto, el precio no puede separarse del plazo.

El proveedor pregunta si puede reducir el pedido. Marta se niega porque las 100 unidades ya están asignadas, pero abre otro ámbito de negociación: el paquete de soporte. No cede en la fecha de entrega, aunque sí es flexible respecto al modo de prestar la asistencia. «Si mantienen la fecha, podríamos reducir el nivel de soporte», propone. Para evitar ambigüedades, lo expresa de forma más llana: «Mantengan la fecha y aceptamos menos soporte».

Ambas partes concretan la concesión. El paquete original incluía dos días de asistencia presencial. El equipo de Marta puede encargarse de la instalación si el proveedor ofrece soporte remoto durante la primera semana y designa un contacto para averías urgentes. El proveedor calcula el ahorro y propone 8.600. Marta señala que la cifra todavía rebasa el límite presupuestario. Evita llamar «barata» a la opción lenta, porque podría menospreciar los costes, y pregunta por la combinación más rentable que conserve el plazo de doce días.

Tras una pausa, el proveedor acepta entregar las 100 unidades en doce días por 8.500. El soporte será remoto y tendrá un objetivo de respuesta de dos horas durante la semana de lanzamiento. Marta repasa en voz alta cantidad, fecha, precio, canal de asistencia y tiempo de respuesta. El proveedor confirma cada punto.

Antes de terminar, acuerdan que prevalecerá el pedido escrito si el recuerdo de la conversación no coincide. Ninguna parte obtiene su primera opción, pero ambas protegen su prioridad principal. El acuerdo es viable porque las concesiones son explícitas, medibles y quedan registradas.
        `,
      ),
      reading(
        'Registro de las condiciones comerciales acordadas',
        'memorando de acuerdo negociado',
        'convertir un compromiso verbal en obligaciones precisas y revisables',
        `
Este memorando recoge las condiciones comerciales acordadas entre la organización de Marta y el proveedor. Sustituye las dos alternativas iniciales: entrega en doce días por 9.200 unidades y entrega en dieciocho días por 8.100.

El proveedor suministrará 100 unidades como máximo doce días naturales después de confirmar el pedido. El precio total será de 8.500 unidades, el límite autorizado por la compradora. La cifra incluye el transporte y el soporte remoto durante el lanzamiento. No incluye personal técnico presencial. En los siete días posteriores a la entrega, el proveedor facilitará un contacto remoto y responderá a las averías urgentes en un plazo de dos horas.

El compromiso refleja las prioridades de ambas partes. Marta no podía cambiar la fecha de lanzamiento ni reducir la cantidad. Sí podía aceptar un paquete de soporte menor. El proveedor no podía mantener la entrega más rápida al precio inferior y conservar a la vez la asistencia presencial. Eliminar los viajes y el trabajo en las instalaciones permitió mantener la fecha dentro del presupuesto máximo. La opción final es rentable, no simplemente barata: protege el resultado importante y reduce un servicio que la compradora puede cubrir con recursos propios.

El pedido debe confirmar tres aspectos. Primero, «doce días» significa días naturales, no laborables. Segundo, el objetivo de respuesta de dos horas se aplica dentro del horario publicado para la semana de lanzamiento. Tercero, cualquier posible demora debe comunicarse en cuanto se conozca, junto con un plan de recuperación. El silencio no implicará que la compradora acepte una fecha posterior.

Marta y el proveedor revisarán el pedido antes de firmarlo. Si la cantidad, el plazo, el precio o el soporte difieren de este registro, corregirán el documento en lugar de confiar en un entendimiento informal. Así queda claro dónde hicieron concesiones mutuas: la compradora conserva plazo y precio; el proveedor limita la parte más costosa del servicio.
        `,
      ),
    ],
  ),

  'b2-professional-fluency': bilingualPair(
    [
      reading(
        'Ninety-two percent is not the whole story',
        'quarterly project review briefing',
        'explain why a positive headline metric does not yet establish launch readiness',
        `
Sam opens the quarterly review with the number everyone has seen on the dashboard: 92 percent of milestones are complete. He does not present it as proof that the project is ready to launch. Three low-risk tasks account for most of the completed count, while the final integration has still not been tested under full load. One critical dependency therefore controls the date more than dozens of finished checklist items.

“We are on schedule by volume, but not yet by delivery confidence,” Sam tells the stakeholders. He displays the completed work, then separates it from the unresolved launch risk. A delay is a schedule change that has already occurred; a risk is a possible future effect. At present, the launch has not been delayed. However, if the integration fails when all users are simulated, the team may need more time. Calling that possibility a confirmed delay would be inaccurate, but ignoring it would be equally misleading.

For the executive audience, Sam says that the headline metric masks concentration risk. When the delivery team asks what that means operationally, he restates it: one untested dependency could move the date. The plainer version prompts a useful question about ownership. Several people have contributed to the integration, but no single person is accountable for the full-load test and its decision.

The group agrees to narrow the release scope by postponing two optional reporting features. It appoints an integration owner with authority to coordinate the test and resolve blocking defects. The launch remains scheduled, but it becomes conditional on a successful test on Friday. Results must include response time, failure rate, and recovery behavior, not just a pass label.

Sam closes by replacing the dashboard’s simple completion percentage with two statements: work completed and confidence in delivery. The project has made substantial progress. It also has one concentrated risk that must be tested before the organization can responsibly call the launch ready.
        `,
      ),
      reading(
        'Launch readiness: action and risk record',
        'project governance record',
        'assign ownership, evidence, and a decision threshold for a conditional launch',
        `
Purpose of record: document the launch decision made at the quarterly review and prevent the 92 percent completion figure from being interpreted as unconditional approval.

Current position: most planned milestones are marked complete. The count is heavily influenced by three low-risk tasks that were divided into several checklist items. The remaining integration dependency is smaller by volume but greater by consequence. It has not been tested with the full expected load. No known delay has been declared; the unresolved item is a launch risk whose impact will depend on Friday’s evidence.

Decision: proceed toward the scheduled date with a narrower scope. Two nonessential reporting features will move to a later release. The core service and its integration remain in scope. Launch approval is conditional on a full-load test that demonstrates acceptable response time, failure rate, and recovery. A green dashboard based only on task count will not satisfy this condition.

Accountability: Priya is the integration owner. She may coordinate engineering, operations, and vendor support; she will also publish the test result and any limitations. Sam remains responsible for presenting the decision to stakeholders. If the test fails, Priya will identify whether the problem can be corrected within the current window. Sam will then communicate either a revised date or a reduced operational plan. This distinction matters: a possible impact becomes a known delay only after evidence changes the schedule.

Communication: executive updates will state that the headline metric previously hid a concentration of risk. Team updates will use the direct version: one untested dependency could move the date. Both descriptions refer to the same condition and must include the Friday decision point.

Review: the group will meet thirty minutes after the test report is issued. It will approve launch, require remediation, or postpone. The record aligns each outcome with an owner and measurable evidence, so progress is not confused with readiness.
        `,
      ),
    ],
    [
      reading(
        'El 92 % no cuenta toda la historia',
        'presentación de una revisión trimestral',
        'explicar por qué una métrica positiva todavía no demuestra que el lanzamiento esté preparado',
        `
Sam abre la revisión trimestral con la cifra que todo el mundo ha visto en el panel: el 92 % de los hitos figura como completado. No la presenta como prueba de que el proyecto esté listo para el lanzamiento. Tres tareas de bajo riesgo explican gran parte del porcentaje, mientras la integración final todavía no se ha probado con carga completa. Por tanto, una sola dependencia crítica condiciona la fecha más que decenas de casillas marcadas.

«Por volumen, vamos según el calendario; por fiabilidad del plazo de entrega, todavía no», explica Sam a las partes interesadas. Muestra el trabajo terminado y lo separa del riesgo pendiente. Un retraso es un cambio de fecha que ya se conoce; un riesgo es un posible impacto futuro. De momento, la fecha no ha cambiado. Sin embargo, si la integración falla al simular a todas las personas usuarias, el equipo podría necesitar más tiempo. Llamarlo ya «retraso» sería inexacto, pero ignorarlo también.

Ante dirección, Sam afirma que la métrica principal oculta un riesgo de concentración. Cuando el equipo pregunta qué significa en la práctica, lo reformula: una dependencia sin probar puede retrasar la fecha. La versión directa provoca una pregunta útil sobre la responsabilidad. Varias personas han trabajado en la integración, pero nadie responde todavía del ensayo completo y de su decisión.

El grupo acuerda reducir el alcance y aplazar dos funciones opcionales de informes. Nombra a una responsable de integración con autoridad para coordinar la prueba y resolver bloqueos. El lanzamiento sigue previsto, pero queda condicionado a una prueba satisfactoria el viernes. El informe incluirá tiempo de respuesta, tasa de fallos y capacidad de recuperación, no solo una etiqueta de aprobado.

Sam cierra sustituyendo el porcentaje único por dos mensajes: trabajo completado y confianza en la entrega. El proyecto ha avanzado mucho. También concentra un riesgo que debe comprobarse antes de declarar responsablemente que el lanzamiento está listo.
        `,
      ),
      reading(
        'Preparación del lanzamiento: registro de acciones y riesgos',
        'acta de gobierno del proyecto',
        'asignar responsabilidad, pruebas y umbrales de decisión para un lanzamiento condicionado',
        `
Objeto del acta: documentar la decisión tomada en la revisión trimestral y evitar que el 92 % de tareas completadas se interprete como una aprobación incondicional.

Situación actual: la mayoría de los hitos previstos figura como terminada. El recuento está dominado por tres tareas de bajo riesgo divididas en varios elementos. La dependencia de integración pendiente ocupa menos volumen, pero tiene consecuencias mayores. No se ha probado con toda la carga prevista. No hay un retraso confirmado; existe un riesgo para el lanzamiento cuyo impacto dependerá de las pruebas del viernes.

Decisión: avanzar hacia la fecha prevista con un alcance menor. Dos funciones de informes no esenciales pasarán a una entrega posterior. El servicio básico y su integración permanecen incluidos. La aprobación queda condicionada a que una prueba con carga completa muestre tiempos de respuesta, fallos y recuperación aceptables. Un panel verde basado solo en la cantidad de tareas no cumplirá esa condición.

Responsabilidad: Priya será la responsable de integración. Podrá coordinar ingeniería, operaciones y soporte del proveedor; también publicará el resultado y sus límites. Sam seguirá encargado de comunicar la decisión. Si la prueba falla, Priya determinará si el problema puede corregirse dentro del plazo. Después, Sam anunciará una fecha revisada o un plan operativo reducido. La distinción es importante: un posible impacto solo se convierte en retraso conocido cuando las pruebas cambian el calendario.

Comunicación: la actualización para dirección indicará que la métrica principal ocultaba un riesgo concentrado. La dirigida al equipo será más directa: una dependencia sin probar puede mover la fecha. Ambas versiones describen la misma situación e incluirán el punto de decisión del viernes.

Revisión: el grupo se reunirá treinta minutos después de publicar el informe. Aprobará el lanzamiento, exigirá correcciones o lo aplazará. Así, cada resultado queda vinculado a una persona responsable y a pruebas medibles.
        `,
      ),
    ],
  ),

  'b2-idioms-register': bilingualPair(
    [
      reading(
        'When the ball did not roll',
        'networking reception narrative',
        'repair an idiom that blocks understanding and continue in a shared neutral register',
        `
At an international networking reception, Leila meets a client who will join her project for the first time. After a brief introduction, she suggests discussing the first commercial decision. “Let’s get the ball rolling,” she says. The client looks toward the activity area and asks whether the reception includes a game. Leila realizes that the idiom has been understood literally.

She does not laugh at the question or repeat the same expression more loudly. She repairs the turn: “I mean, let’s begin with the first decision.” The client nods and says that the direct version is much clearer. That small repair changes the tone of the exchange. Leila’s stance is collaborative: rapport matters, but shared understanding matters more. She had chosen the idiom to sound relaxed, not to display familiarity at the client’s expense.

The client then describes a previous supplier whose formal updates contained unexplained slang. Team members were reluctant to interrupt, so they sometimes agreed to actions they had not fully understood. Leila recognizes the risk. She says that rapport should make clarification easier, not create pressure to pretend that every phrase is familiar.

When another guest joins them, Leila tests two possible openings. “Shall we kick things off?” is vivid and informal. “Shall we begin the discussion?” is neutral and explicit. The first may suit colleagues who already share the expression; the second is safer for a new international group. She chooses the neutral version without suggesting that the idiom itself is wrong.

The three participants agree on a simple practice for the project. Any person may ask, “What do you mean by that?” without apology. The speaker will reformulate the idea rather than merely repeat it. They continue the reception using direct, neutral language and discover that the conversation feels no less friendly. Leila builds rapport by noticing the misunderstanding, repairing it promptly, and giving clarity priority over a forced display of informality.
        `,
      ),
      reading(
        'Communication agreement for the new client team',
        'client onboarding note',
        'set expectations for idioms, slang, and clarification in formal international updates',
        `
The new client team works across several regions and professional backgrounds. This note records the communication approach agreed after the networking reception.

Project updates will use a neutral register by default. Writers should prefer an explicit action such as “begin the discussion,” “review the figures,” or “decide the next step” when an informal idiom could be interpreted in more than one way. Familiar expressions are not forbidden. They can create warmth when participants share them. They should not, however, carry essential information unless the intended meaning is also clear from the context.

The agreement follows two recent examples. At the reception, “get the ball rolling” was understood as a reference to a literal activity. The speaker immediately repaired the turn with “let’s begin with the first decision,” and the conversation continued. The client also reported that a former supplier used unexplained slang in formal reports. Readers sometimes remained silent because they did not want to appear inexperienced. As a result, apparent agreement did not always represent shared understanding.

The team will treat requests for clarification as normal project work. A reader may ask, “What I mean is unclear here; could you restate it?” In a live conversation, a shorter “What do you mean by that?” is sufficient. The original speaker should respond with a new formulation, an example, or a named action. Repeating the same slang or offering only a dictionary meaning may not resolve the practical question.

Register can still shift with audience and purpose. “Kick things off” may sound natural among close colleagues; “begin the discussion” is more suitable in a formal record or with a new client. Neither choice proves greater competence. The appropriate choice is the one that supports the relationship and makes the decision accessible.

Leila will review the first two client updates for unexplained local expressions. After that, responsibility belongs to everyone. The goal is not flat, impersonal language. It is a team in which rapport and precision reinforce each other.
        `,
      ),
    ],
    [
      reading(
        'Cuando la pelota no se puso en juego',
        'relato de una recepción profesional',
        'aclarar un modismo que bloquea la comprensión y continuar con un registro neutro compartido',
        `
En una recepción profesional internacional, Leila conoce a un cliente que se incorporará por primera vez a su proyecto. Después de presentarse, propone hablar de la primera decisión comercial. «Pongamos la pelota en juego», dice. El cliente mira hacia la zona de actividades y pregunta si la recepción incluye algún juego. Leila comprende que el modismo se ha interpretado literalmente.

No se ríe de la pregunta ni repite la misma expresión con más volumen. «Quiero decir que empecemos por la primera decisión», aclara. El cliente asiente y comenta que la versión directa resulta mucho más clara. Esa pequeña reparación cambia el tono del encuentro. Leila había elegido el modismo para sonar cercana, pero el entendimiento común le importa más que demostrar familiaridad con el lenguaje informal.

El cliente cuenta entonces que un proveedor anterior llenaba sus informes formales de jerga sin explicar. Algunos miembros del equipo evitaban interrumpir y, en ocasiones, aceptaban acciones que no habían comprendido del todo. Leila reconoce el riesgo. Crear cercanía debería facilitar las preguntas, no presionar a las personas para que finjan conocer todas las expresiones.

Cuando se une otra invitada, Leila compara dos aperturas. «Arranquemos» es dinámica e informal. «Iniciemos la conversación» es neutra y explícita. La primera puede funcionar entre colegas que ya comparten ese uso; la segunda es más segura para un grupo internacional nuevo. Leila elige la versión neutra sin afirmar que el modismo sea incorrecto.

Las tres personas acuerdan una práctica sencilla. Cualquiera podrá preguntar «¿Qué quiere decir con eso?» sin disculparse. Quien haya hablado reformulará la idea en vez de limitarse a repetirla. Continúan la recepción con lenguaje directo y descubren que la conversación no pierde calidez. Leila crea confianza porque detecta el malentendido, lo aclara enseguida y da prioridad a la comprensión sobre una informalidad forzada.
        `,
      ),
      reading(
        'Acuerdo de comunicación para el nuevo equipo',
        'nota de incorporación de un cliente',
        'fijar expectativas sobre modismos, jerga y aclaraciones en comunicaciones internacionales',
        `
El nuevo equipo trabaja desde varias regiones y reúne perfiles profesionales distintos. Esta nota recoge el enfoque de comunicación acordado después de la recepción.

Las actualizaciones del proyecto utilizarán por defecto un registro neutro. Cuando un modismo informal pueda interpretarse de varias maneras, conviene expresar la acción: «iniciar la conversación», «revisar las cifras» o «decidir el siguiente paso». No se prohíben las expresiones familiares. Pueden aportar cercanía cuando las personas las comparten. Sin embargo, no deben contener información esencial si la intención no queda clara en el contexto.

El acuerdo parte de dos experiencias. En la recepción, «pongamos la pelota en juego» se entendió como referencia a una actividad literal. Leila aclaró de inmediato «empecemos por la primera decisión» y la conversación continuó. El cliente también relató que un proveedor anterior usaba jerga sin explicar en informes formales. Algunas personas guardaban silencio para no parecer inexpertas. En consecuencia, un acuerdo aparente no siempre significaba que todas habían entendido lo mismo.

El equipo considerará normales las peticiones de aclaración. Una persona puede escribir: «No entiendo la intención de este punto; ¿podría reformularlo?». En directo basta con «¿Qué quiere decir con eso?». Quien emitió el mensaje deberá ofrecer otra formulación, un ejemplo o una acción concreta. Repetir la misma jerga o dar solo una definición puede no resolver la duda práctica.

El registro seguirá adaptándose a la audiencia y al propósito. «Arranquemos» puede sonar natural entre colegas cercanos; «iniciemos la conversación» encaja mejor en un acta formal o ante un cliente nuevo. Ninguna opción demuestra por sí sola mayor competencia. La adecuada es la que cuida la relación y hace accesible la decisión.

Leila revisará las dos primeras actualizaciones para detectar expresiones locales sin contexto. Después, la responsabilidad será común. El objetivo no es escribir de forma plana, sino conseguir que cercanía y precisión se refuercen.
        `,
      ),
    ],
  ),

  'b2-presentations': bilingualPair(
    [
      reading(
        'Three findings instead of seventeen metrics',
        'product demonstration account',
        'reorganize dense evidence into a measured recommendation for a mixed audience',
        `
Noah begins the product demonstration with a slide containing seventeen metrics. The audience can read individual numbers, but it cannot see which ones support his recommendation. He pauses before explaining the chart and asks for the dense slide to be replaced. Only three measures affect the decision: first-response time, repeat contacts, and unresolved cases.

The simplified view tells a more useful story. In a fictional four-week trial, the product produced faster first replies. The repeat-contact rate did not improve, which means that many people still had to ask again. The number of unresolved cases also remained high enough to require attention. Noah describes the result carefully: “The trial supports consolidation, but not yet a full rollout.” He refuses to treat one faster measure as proof that the whole service has improved.

A specialist asks whether the trial proves that consolidation is the correct strategy. Noah distinguishes the verbs. “Proves” would overstate certainty after only four weeks. “Suggests” matches the limited evidence and leaves room for another result. When he uses the technical phrase “repeat-contact rate,” he immediately adds a plain explanation for the rest of the room: these are people who had to return because their issue was not settled the first time.

The new slide contains three headings, one finding under each, and a proposed action. Noah recommends a second trial before any complete rollout. The next test will keep the faster first response but examine whether revised workflows reduce repeated contacts and unresolved cases.

During questions, a finance manager asks why the organization should pay for another trial. Noah answers directly. A limited second test costs less than deploying the product widely and then discovering that speed has hidden unresolved demand. He gives the expected test cost, names the decision date, and states what improvement would justify expansion. By the end, the audience understands both the promise and the limit of the evidence. The presentation succeeds because the recommendation is visible, qualified, and linked to a concrete next step.
        `,
      ),
      reading(
        'Answers after the demonstration',
        'audience question-and-answer digest',
        'record how the presenter addressed certainty, accessibility, cost, and the next trial',
        `
Question: Why were most figures removed from the original slide?

Answer: The seventeen metrics were not equally relevant to the recommendation. The final slide retained response time, repeat contacts, and unresolved cases. The other measures remain in the technical appendix, but displaying all of them together obscured the main takeaway for a mixed audience.

Question: What did the four-week trial actually establish?

Answer: First replies were faster under the new arrangement. The trial did not show an improvement in the number of people who had to ask again, and it did not eliminate unresolved cases. Noah therefore said that the evidence “suggests” a benefit rather than “proves” the product is ready for a full rollout. Four weeks of limited evidence support another test, not an irreversible decision.

Question: Does “repeat-contact rate” mean customer dissatisfaction?

Answer: Not necessarily. It counts people who contacted the service again about the same issue. Some may have needed additional information; others may not have received a complete resolution. The measure identifies a pattern but does not, on its own, explain every cause.

Question: Why spend money on a second trial?

Answer: A controlled test can examine the unresolved weakness before the organization commits to deployment at scale. The second trial will compare the faster response with workflow changes intended to reduce repeat contacts. Its cost is lower than reversing a full rollout or supporting a system that moves quickly without settling cases.

Question: What happens next?

Answer: The team will run a second trial with three published success measures. It will then recommend expansion, revision, or withdrawal. The decision will not rely on a single attractive number.

The digest confirms Noah’s measured position: consolidate enough to test the approach properly, but do not claim complete success. His answers translated specialist terminology, acknowledged limited evidence, and addressed the cost question without avoiding the underlying trade-off.
        `,
      ),
    ],
    [
      reading(
        'Tres hallazgos en lugar de diecisiete métricas',
        'relato de una demostración de producto',
        'reorganizar datos densos en una recomendación prudente para un público diverso',
        `
Noah empieza la demostración con una diapositiva que contiene diecisiete métricas. El público puede leer cifras aisladas, pero no sabe cuáles respaldan la recomendación. Antes de explicar el gráfico, Noah se detiene y pide sustituir la diapositiva densa. Solo tres medidas influyen en la decisión: tiempo de la primera respuesta, contactos repetidos y casos pendientes.

La versión simplificada cuenta una historia más útil. En un ensayo ficticio de cuatro semanas, el producto permitió responder antes por primera vez. La tasa de contactos repetidos no mejoró; muchas personas tuvieron que volver a preguntar. El número de casos pendientes también siguió siendo importante. Noah describe el resultado con cautela: «El ensayo respalda la unificación, pero todavía no un despliegue total». No presenta una sola mejora de velocidad como prueba de que todo el servicio funcione mejor.

Una especialista pregunta si el ensayo demuestra que unificar es la estrategia correcta. Noah distingue los verbos. «Demuestra» exageraría la certeza después de cuatro semanas. «Sugiere» se ajusta a unas pruebas limitadas y permite que aparezcan otros resultados. Cuando emplea «tasa de contactos repetidos», añade enseguida una explicación para el resto de la sala: personas que tuvieron que volver porque su problema no se resolvió la primera vez.

La nueva diapositiva tiene tres títulos, un hallazgo bajo cada uno y una acción propuesta. Noah recomienda un segundo ensayo antes de desplegar el producto por completo. La prueba mantendrá la respuesta inicial rápida, pero comprobará si unos flujos de trabajo revisados reducen los contactos repetidos y los casos pendientes.

En el turno de preguntas, una responsable financiera pregunta por qué pagar otro ensayo. Noah responde directamente. Una prueba limitada cuesta menos que desplegar el producto y descubrir después que la velocidad ocultaba demanda sin resolver. Indica el coste previsto, la fecha de decisión y la mejora necesaria para ampliar el uso. Al terminar, el público comprende la promesa y también el límite de los datos. La presentación funciona porque la recomendación es visible, matizada y conduce a un siguiente paso concreto.
        `,
      ),
      reading(
        'Respuestas después de la demostración',
        'resumen de preguntas del público',
        'registrar cómo el ponente abordó la certeza, la accesibilidad, el coste y el siguiente ensayo',
        `
Pregunta: ¿Por qué se eliminaron casi todas las cifras de la diapositiva original?

Respuesta: Las diecisiete métricas no tenían la misma importancia para la recomendación. La versión final conservó el tiempo de respuesta, los contactos repetidos y los casos pendientes. Los demás datos siguen en el anexo técnico, pero mostrarlos juntos ocultaba la idea principal para un público mixto.

Pregunta: ¿Qué estableció realmente el ensayo de cuatro semanas?

Respuesta: Las primeras contestaciones fueron más rápidas. La prueba no mostró una mejora en el número de personas que tuvieron que volver a preguntar ni eliminó los casos sin resolver. Por eso, Noah afirmó que los datos «sugieren» un beneficio, no que «demuestran» que el producto esté listo para un despliegue total. Un periodo breve justifica otra prueba, no una decisión irreversible.

Pregunta: ¿La «tasa de contactos repetidos» significa insatisfacción?

Respuesta: No necesariamente. Cuenta a quienes contactaron de nuevo por el mismo asunto. Algunas personas quizá necesitaron más información; otras pudieron recibir una solución incompleta. La medida muestra un patrón, pero no explica por sí sola todas las causas.

Pregunta: ¿Por qué gastar en un segundo ensayo?

Respuesta: Una prueba controlada permite estudiar la debilidad antes de comprometer recursos a gran escala. El nuevo ensayo combinará la respuesta rápida con cambios destinados a reducir las consultas repetidas. Cuesta menos que revertir un despliegue completo o mantener un sistema veloz que deja asuntos pendientes.

Pregunta: ¿Cuál es el siguiente paso?

Respuesta: El equipo realizará otro ensayo con tres criterios publicados. Después recomendará ampliar, revisar o retirar la solución. La decisión no dependerá de una cifra llamativa.

El resumen confirma la postura prudente de Noah: unificar lo necesario para probar bien el enfoque, sin declarar un éxito completo. Sus respuestas tradujeron la terminología, reconocieron la limitación de las pruebas y contestaron la cuestión económica sin ocultar la contrapartida.
        `,
      ),
    ],
  ),

  'b2-complex-grammar': bilingualPair(
    [
      reading(
        'The vehicle that may not arrive',
        'contingency workshop transcript',
        'separate real conditions, possible consequences, and past counterfactuals while choosing a robust response',
        `
Ana presents the operations team with a fictional emergency: refrigeration fails for two hours at a shared storage site. The first proposal is to move all stock immediately to another warehouse. It would protect every item, but it depends on a backup vehicle that may already be assigned elsewhere.

“We should choose the plan that remains workable if the vehicle does not arrive,” Ana says. One participant replies, “If the alarm sounded, we would move the stock.” Ana asks whether that sentence describes the live procedure or an imagined situation. The team rewrites it as a real condition: “If the alarm sounds, move the stock.” The instruction now connects a possible future event with the required action.

They then examine an earlier equipment fault. “If the sensor had worked, we would have known sooner” does not describe the next response. It reflects on a past condition that did not occur and its unreal consequence. Keeping that counterfactual separate prevents the team from confusing an explanation of the previous failure with an instruction for the new outage.

The drill log shows that a spare cold room is likely to have capacity for half the stock. A second vehicle is possible, but there is weaker evidence that it will be available. The team therefore rejects a plan that protects everything only when both uncertain resources appear.

Their final response uses stages. When the alarm sounds, staff perform a manual temperature check and move the most sensitive stock to the spare room. They request the backup vehicle at the same time. If it arrives, the remaining stock is relocated. If it has not arrived after thirty minutes, the operations lead decides whether to use insulated containers or discard items approaching the safety limit.

The chosen plan does not remove uncertainty. It makes each condition visible and assigns a consequence that remains workable under more than one outcome. By the end of the workshop, the team has a real instruction, a past lesson, and a decision point rather than a chain of mixed hypothetical statements.
        `,
      ),
      reading(
        'Two-hour refrigeration outage playbook',
        'operational contingency procedure',
        'turn the workshop decision into timed conditional actions and accountable choices',
        `
Scenario: refrigeration is unavailable for up to two hours at the shared storage site. The procedure protects high-risk stock first and does not assume that a backup vehicle will be available.

Immediate condition and action: if the alarm sounds, the shift supervisor confirms the alarm, records the time, and orders a manual temperature check. Staff keep the doors closed except when moving identified stock. If the reading remains within the safe range, monitoring continues every ten minutes. If it reaches the first threshold, the staged relocation begins.

Stage one: move temperature-sensitive items to the spare cold room. The drill log indicates that this room is likely to hold about half the stock. “Likely” reflects repeated evidence from previous exercises; it is stronger than saying capacity is merely possible. The supervisor must still check the available space before promising that quantity.

Parallel request: contact the transport provider when stage one begins. If the backup vehicle is available, load the remaining priority items in the published order. If the provider cannot confirm a vehicle, do not wait without taking another action.

Thirty-minute decision point: after thirty minutes, the operations lead reviews manual temperatures, spare-room capacity, and the transport response. If the vehicle has arrived, continue relocation. If it has not, use insulated containers for items that can remain safe until the next review. Discard only stock that crosses the defined safety limit; do not treat the outage itself as proof that every item is unsafe.

Past review: the statement “If the sensor had worked, we would have known earlier” belongs in the incident analysis, not in the live instructions. It explains an unreal past alternative and supports maintenance action. It must not replace the current condition, “If the alarm sounds, move the stock.”

Closure: record every temperature, movement, decision, and owner. The event ends only when refrigeration is restored or all stock has reached a safe location. This staged plan remains usable even when the vehicle does not arrive.
        `,
      ),
    ],
    [
      reading(
        'El vehículo que quizá no llegue',
        'transcripción de un taller de contingencias',
        'separar condiciones reales, consecuencias posibles y situaciones contrafactuales al elegir una respuesta sólida',
        `
Ana plantea al equipo una emergencia ficticia: la refrigeración falla durante dos horas en un almacén compartido. La primera propuesta consiste en trasladar inmediatamente todo el material. Protegería todas las existencias, pero depende de un vehículo de reserva que quizá ya esté prestando otro servicio.

«Debemos elegir el plan que siga funcionando si el vehículo no llega», afirma Ana. Una persona responde: «Si sonara la alarma, trasladaríamos el material». Ana pregunta si la frase describe el procedimiento real o una situación imaginaria. El equipo la reformula como condición posible: «Si suena la alarma, trasladamos el material». La instrucción vincula ahora un hecho futuro con la acción requerida.

Después revisan un fallo anterior. «Si el sensor hubiera funcionado, lo habríamos sabido antes» no indica qué deben hacer ahora. Reflexiona sobre una condición pasada que no ocurrió y sobre su consecuencia irreal. Separarla evita confundir la explicación del fallo anterior con las instrucciones para la nueva interrupción.

El registro del simulacro muestra que probablemente habrá espacio para la mitad de las existencias en una cámara auxiliar. También es posible conseguir otro vehículo, pero las pruebas sobre su disponibilidad son más débiles. Por eso, el equipo rechaza un plan que solo protege todo si aparecen ambos recursos inciertos.

La respuesta final se organiza por fases. Cuando suena la alarma, el personal realiza un control manual y traslada primero el material más sensible. Al mismo tiempo solicita el vehículo. Si llega, mueve el resto. Si después de treinta minutos no ha llegado, la responsable decide entre usar contenedores aislantes o desechar los productos que se acerquen al límite de seguridad.

El plan no elimina la incertidumbre. Hace visibles las condiciones y asigna consecuencias que siguen siendo viables ante distintos resultados. Al terminar, el equipo dispone de una instrucción real, una lección sobre el pasado y un punto de decisión, no de una cadena de hipótesis mezcladas.
        `,
      ),
      reading(
        'Procedimiento ante un corte de refrigeración de dos horas',
        'protocolo operativo de contingencia',
        'convertir la decisión del taller en acciones condicionales, tiempos y responsabilidades',
        `
Situación: la refrigeración deja de funcionar durante un máximo de dos horas en el almacén compartido. El procedimiento protege primero el material de mayor riesgo y no da por supuesto que habrá un vehículo de reserva.

Condición y acción inmediatas: si suena la alarma, la persona responsable del turno la confirma, anota la hora y ordena un control manual de temperatura. Las puertas permanecen cerradas salvo durante los traslados. Si la lectura continúa dentro del intervalo seguro, se repite cada diez minutos. Si alcanza el primer umbral, comienza el traslado por fases.

Primera fase: mover los productos sensibles a la cámara auxiliar. El registro del simulacro indica que probablemente tendrá capacidad para la mitad. «Probable» se basa en varios ensayos y expresa más respaldo que «posible». Aun así, hay que verificar el espacio antes de prometer una cantidad.

Petición paralela: contactar con la empresa de transporte al iniciar la primera fase. Si el vehículo está disponible, se carga el resto de los productos prioritarios en el orden publicado. Si la empresa no lo confirma, el equipo no debe esperar sin adoptar otra medida.

Punto de decisión a los treinta minutos: la responsable revisa temperaturas, capacidad disponible y respuesta del transporte. Si el vehículo ha llegado, continúa el traslado. Si no, se utilizan contenedores aislantes para lo que pueda mantenerse seguro hasta la siguiente revisión. Solo se desecha el material que supere el límite definido; el corte no demuestra por sí solo que todo sea inseguro.

Revisión posterior: «Si el sensor hubiera funcionado, lo habríamos sabido antes» pertenece al análisis del incidente, no a las instrucciones en directo. Explica una alternativa pasada y fundamenta una medida de mantenimiento. No sustituye a la condición real «Si suena la alarma, trasladamos el material».

Cierre: se registran temperaturas, movimientos, decisiones y responsables. El incidente termina cuando vuelve la refrigeración o todo el material está en un lugar seguro. El plan sigue funcionando aunque el vehículo no llegue.
        `,
      ),
    ],
  ),

  'c1-register-shifts': bilingualPair(
    [
      reading(
        'Escalation note: Friday rehearsal at risk',
        'formal project escalation email',
        'raise a serious process failure with tact, evidence, accountability, and a timed request',
        `
Subject: Data feed required today for Friday’s client rehearsal

Dear Amara,

I am writing because the data feed is now three days late and Friday’s client rehearsal cannot proceed without it. Two agreed checkpoints passed without a file or advance warning. I am concerned that those missed checkpoints have put the rehearsal at risk and left both teams with less time to test the final sequence.

Could you please arrange delivery of the complete file by 12:00 today? If that timing is no longer possible, I would appreciate a call this morning so that we can agree a reduced rehearsal scope with the client. Please also name one person who will own status updates until the feed is stable. A brief message before each checkpoint will allow us to respond to a problem while options remain open.

I want to be clear about the issue without making assumptions about its cause. My first draft described the delivery as “careless,” but that would be a judgment about people rather than an account of the process. The evidence supports a narrower conclusion: the delay was not communicated, despite two planned opportunities to do so. That distinction does not remove accountability. It identifies the behavior that needs to change and gives us something specific to repair.

Our immediate priority is to protect the client rehearsal. If the file arrives by noon, David will validate it and confirm by 15:00 whether the full session can continue. If it does not, I will contact the client with the revised scope after our call. For future deliveries, the named owner should report any likely miss before the checkpoint rather than after the deadline.

The request is deliberately limited to the information and action required today. It does not ask your team to settle the wider contract question during an operational incident. Once the rehearsal is secure, we can review why the approval stalled and decide whether the existing checkpoints are still realistic.

We value the partnership and want to resolve this without weakening the standard both teams agreed. Please confirm the delivery time and owner by 10:00.

Kind regards,

David
        `,
      ),
      reading(
        'From accusation to accountable action',
        'communication review and meeting record',
        'document how a direct accusation was replaced by precise process language without minimizing the failure',
        `
The escalation began with a draft that read: “You failed to deliver again, and this is unacceptable.” It expressed David’s frustration, but it did not identify the remedy and threatened the working relationship with a senior partner. Before sending it, he separated what could be demonstrated from what he had inferred.

The demonstrable facts were serious. A required data feed was three days late. The delay had already blocked a rehearsal with the client. Two checkpoints had passed without the promised file or any advance warning. Those facts justified escalation. They did not justify a broad judgment about the partner’s character or an accusation that every previous delivery had failed.

David revised the central sentence to: “I’m concerned that the two missed checkpoints have put Friday’s rehearsal at risk.” The change increased tact but did not make the message vague. It named the missed commitments, their consequence, and the event that required protection. He also replaced “careless” with a process-focused description: the delay was uncommunicated. A character judgment is difficult to answer constructively; a description of missing notice points toward a new reporting practice.

During the same-day call, the partner explained that an internal approval had stalled the export and accepted that the team should have warned David earlier. They agreed to provide the file by 12:00 and appointed Lina as owner of future updates. If the noon deadline proved impossible, Lina would call immediately rather than wait for another written exchange. David would then reduce the rehearsal scope and inform the client.

The record notes two different kinds of distance. The final email used formal courtesy because the matter involved a senior partner and a documented obligation. The call allowed plainer language once both sides had acknowledged the facts. In neither channel did tact mean concealing responsibility.

The feed arrived at 11:42. David’s team validated it that afternoon and preserved the full rehearsal. More importantly, the escalation ended with a named owner, a reporting rule, and an alternative if timing failed. The revised register protected the relationship because it made accountability actionable, not because it softened the evidence.

At the next project review, both organizations retained the new ownership rule and added the approval dependency to the shared schedule.
        `,
      ),
    ],
    [
      reading(
        'Nota urgente: riesgo para el ensayo del viernes',
        'correo formal de escalada de proyecto',
        'plantear un fallo grave con tacto, pruebas, responsabilidad y una petición con plazo',
        `
Asunto: Flujo de datos necesario hoy para el ensayo del viernes

Estimada Amara:

Me dirijo a usted porque el flujo de datos acumula tres días de retraso y el ensayo con el cliente no puede realizarse sin él. Han pasado dos puntos de control acordados sin que recibamos el archivo ni un aviso previo. Me preocupa que esos hitos incumplidos hayan puesto en riesgo el ensayo y hayan dejado a ambos equipos menos tiempo para probar la secuencia final.

¿Podría organizar la entrega del archivo completo antes de las 12:00 de hoy? Si ese plazo ya no es posible, agradecería una llamada esta mañana para acordar con el cliente un alcance reducido. Le ruego también que designe a una persona responsable de las actualizaciones hasta que el flujo sea estable. Un mensaje breve antes de cada hito nos permitirá responder cuando todavía existan alternativas.

Quiero describir el problema con claridad, sin suponer una causa que no conocemos. Mi primer borrador calificaba la entrega de «negligente», pero eso juzgaría a las personas en lugar de explicar el proceso. Las pruebas permiten una conclusión más precisa: el retraso no se comunicó, a pesar de que había dos momentos previstos para hacerlo. La distinción no elimina la responsabilidad. Identifica la conducta que debe cambiar y ofrece una medida concreta para corregirla.

La prioridad inmediata es proteger el ensayo. Si el archivo llega antes del mediodía, David lo validará y confirmará a las 15:00 si puede mantenerse la sesión completa. Si no llega, informaré al cliente del alcance revisado después de nuestra llamada. En futuras entregas, la persona designada deberá comunicar cualquier posible incumplimiento antes del punto de control.

La petición se limita a la información y a la acción necesarias hoy. No exige resolver durante el incidente todas las cuestiones del contrato. Cuando el ensayo esté protegido, podremos revisar por qué se detuvo la aprobación y decidir si los puntos de control actuales siguen siendo realistas.

Valoramos la colaboración y deseamos resolver la situación sin rebajar el nivel acordado. Le agradecería que confirmara antes de las 10:00 la hora de entrega y el nombre de la persona responsable.

Atentamente:

David
        `,
      ),
      reading(
        'De la acusación a una acción responsable',
        'revisión de comunicación y acta de reunión',
        'documentar cómo una acusación directa se convirtió en lenguaje preciso sin minimizar el fallo',
        `
La escalada empezó con un borrador que decía: «Han vuelto a incumplir y esto es inaceptable». Reflejaba la frustración de David, pero no indicaba una solución y amenazaba la relación con una socia sénior. Antes de enviarlo, separó lo que podía demostrar de lo que había inferido.

Los hechos eran graves. El flujo de datos llevaba tres días de retraso. La demora ya había bloqueado un ensayo con el cliente. Habían pasado dos puntos de control sin que llegara el archivo ni hubiera aviso previo. Esos datos justificaban elevar el asunto. No justificaban un juicio general sobre la forma de trabajar de la socia ni la afirmación de que todas las entregas anteriores hubieran fallado.

David cambió la frase principal por «Me preocupa que los dos hitos incumplidos pongan en riesgo el ensayo del viernes». La modificación añadió tacto sin volver impreciso el mensaje. Nombró los compromisos incumplidos, su consecuencia y el evento que debía protegerse. También sustituyó «negligente» por una descripción centrada en el proceso: no se avisó del retraso. Un juicio sobre el carácter es difícil de responder; describir la falta de comunicación conduce a una práctica nueva.

Durante la llamada de ese mismo día, la socia explicó que una aprobación interna había detenido la exportación y reconoció que debieron avisar. Acordaron entregar el archivo antes de las 12:00 y nombraron a Lina responsable de las actualizaciones. Si el plazo resultaba imposible, Lina llamaría de inmediato. David reduciría entonces el alcance del ensayo e informaría al cliente.

El acta distingue dos tipos de distancia. El correo final empleó cortesía formal porque trataba con una socia sénior y una obligación documentada. La llamada permitió un lenguaje más llano cuando ambas partes reconocieron los hechos. En ningún canal el tacto ocultó la responsabilidad.

El flujo llegó a las 11:42 y el equipo conservó el ensayo completo. Más importante aún, la escalada terminó con una responsable, una regla de comunicación y una alternativa si fallaba el plazo. El registro revisado protegió la relación porque convirtió la responsabilidad en acciones, no porque suavizara las pruebas.

En la siguiente revisión, ambas organizaciones mantuvieron la nueva regla e incorporaron la dependencia de aprobación al calendario común.
        `,
      ),
    ],
  ),

  'c1-persuasive-writing': bilingualPair(
    [
      reading(
        'A practical use for an empty public building',
        'civic policy newsletter editorial',
        'persuade readers to support a feasibility vote with sourced evidence and a bounded claim',
        `
An unused municipal building should not remain empty while local families wait for suitable homes. At next month’s meeting, the council can take a practical first step: approve a feasibility study to convert the building into twenty-four mixed-size homes and a shared service room.

The proposal is targeted, not a complete answer to the housing shortage. A fictional register compiled by the municipal housing office on 30 April lists sixty-one eligible households waiting for accommodation. The figure describes applicants who met the published criteria on that date; it does not include every person with a housing need. Even with that limitation, the gap between an unused asset and documented demand deserves serious examination.

Some critics argue that the building has remained vacant because renovation would cost too much. Cost is a legitimate concern, and the editorial board does not ask the council to approve construction without estimates. That is precisely why a feasibility vote matters. It would authorize structural assessment, cost ranges, accessibility planning, and options for financing. Rejecting the study because the final price is unknown would ensure that the price remains unknown.

The building’s layout offers a specific opportunity. Current plans show space for homes of several sizes rather than a single repeated unit. A shared service room could host scheduled advice on benefits, employment, and tenancy without turning private homes into offices. These features may change after technical review, but they give the study a concrete starting point.

We recommend that councillors support the feasibility vote and require the resulting report to publish renovation costs, operating assumptions, and alternative uses. The project should proceed only if the evidence shows that it can deliver safe, accessible homes at a defensible cost.

Readers can help move the decision from assertion to evidence. Contact your ward representatives before the meeting and ask them to vote for the study, not for an unchecked promise. Twenty-four homes will not transform the entire housing system. They could make a measurable local contribution and establish whether a neglected public building can serve people again.

The vote is modest in scope, but it creates the evidence needed for a responsible decision. Doing nothing would leave both the building and the central questions unchanged.
        `,
      ),
      reading(
        'Editorial evidence review: the housing proposal',
        'editorial board fact-check memorandum',
        'strengthen a persuasive case by sourcing claims, answering objections, and narrowing its call to action',
        `
The first newsletter draft described the proposed conversion as “a transformative solution that will end local housing pressure.” The editorial board rejected that sentence. A twenty-four-home project cannot support such an expansive claim, and the draft offered assertion where readers needed evidence. The revised position is narrower: the project may make a measurable contribution if a feasibility study confirms cost, safety, and accessibility.

The board verified the core scenario used in the fictional editorial. The unused municipal building has enough preliminary space for twenty-four mixed-size homes and a shared service room. The housing office’s dated waiting list contains sixty-one eligible households. The revised article names that source and date and explains its limitation: the list is not a complete count of everyone who needs housing. This context makes the number more credible, not less useful.

The strongest objection concerns renovation cost. The first draft dismissed it by claiming that vacancy was “more expensive than action,” without a calculation. The final version acknowledges that the cost is unknown and changes the requested decision. Readers are not asked to support immediate construction. They are asked to support a feasibility vote that would obtain structural findings, cost ranges, and funding options. The rebuttal now responds to the objection instead of changing the subject.

Voice also required revision. The newsletter can say “we recommend” when expressing the board’s considered position. It should reserve “you must” for the direct call to readers, where the requested action is specific: contact representatives and ask for support at the vote. Repeating commands throughout the article would make the editorial sound certain before its evidence had earned that certainty.

The publication checklist records four final safeguards. The article must not say the project will solve the shortage. It must identify the waiting-list source. It must acknowledge renovation cost. It must describe the vote accurately as authorization for a study. With those changes, the argument has a clear thesis, a fair response to the vacancy objection, and a call to action proportionate to the decision actually available.

The board approved publication after confirming that the headline, opening paragraph, and social summary preserved those same limits rather than restoring the original expansive promise.
        `,
      ),
    ],
    [
      reading(
        'Un uso práctico para un edificio público vacío',
        'editorial de un boletín de política ciudadana',
        'persuadir al público para apoyar un estudio de viabilidad con pruebas y una afirmación delimitada',
        `
Un edificio municipal sin uso no debería seguir vacío mientras familias de la zona esperan una vivienda adecuada. En la reunión del próximo mes, el ayuntamiento puede dar un primer paso práctico: aprobar un estudio de viabilidad para convertir el inmueble en veinticuatro viviendas de varios tamaños y una sala de servicios compartida.

La propuesta es específica; no resolverá toda la escasez. Un registro ficticio elaborado por la oficina municipal de vivienda el 30 de abril incluye a sesenta y un hogares que cumplían los requisitos para recibir alojamiento. La cifra describe las solicitudes válidas en esa fecha, no a todas las personas con necesidad de vivienda. Incluso con esa limitación, la distancia entre un activo vacío y una demanda documentada merece un análisis serio.

Algunas voces sostienen que el edificio permanece desocupado porque la reforma sería demasiado cara. El coste es una preocupación legítima y el consejo editorial no pide autorizar obras sin presupuestos. Precisamente por eso hace falta votar el estudio. Permitiría evaluar la estructura, calcular intervalos de costes, planificar la accesibilidad y explorar financiación. Rechazarlo porque se desconoce el precio final garantizaría que ese precio siguiera sin conocerse.

La distribución ofrece una oportunidad concreta. Los planos preliminares permiten estudiar viviendas de distintos tamaños, no una unidad repetida. Una sala común podría acoger asesoramiento programado sobre prestaciones, empleo y alquiler sin convertir las casas en oficinas. La revisión técnica puede modificar estas ideas, pero constituyen un punto de partida real.

Recomendamos que los concejales apoyen el estudio y exijan que el informe publique los costes, los supuestos de funcionamiento y otros usos posibles. El proyecto solo debería continuar si las pruebas muestran que puede ofrecer viviendas seguras y accesibles a un coste defendible.

Quienes leen el boletín pueden ayudar a pasar de las afirmaciones a los datos. Pónganse en contacto con sus representantes y pídanles que voten a favor del estudio, no de una promesa sin comprobar. Veinticuatro viviendas no transformarán todo el sistema. Sí podrían aportar una mejora local medible y revelar si un edificio olvidado puede volver a prestar servicio.

La votación tiene un alcance modesto, pero crea las pruebas necesarias para decidir con responsabilidad.
        `,
      ),
      reading(
        'Revisión editorial de las pruebas sobre vivienda',
        'memorando de verificación del consejo editorial',
        'reforzar un argumento persuasivo mediante fuentes, una objeción respondida y una petición proporcionada',
        `
El primer borrador calificaba la conversión como «una solución transformadora que acabará con la presión sobre la vivienda». El consejo editorial rechazó la frase. Un proyecto de veinticuatro hogares no sostiene una afirmación tan amplia y el texto ofrecía seguridad donde el público necesitaba pruebas. La posición revisada es más limitada: la iniciativa puede realizar una contribución medible si un estudio confirma coste, seguridad y accesibilidad.

El consejo comprobó los datos del caso ficticio. El edificio municipal sin uso dispone de espacio preliminar para veinticuatro viviendas de varios tamaños y una sala de servicios. La lista fechada de la oficina de vivienda contiene sesenta y un hogares que cumplen los requisitos. El artículo definitivo nombra la fuente y explica su límite: no es un recuento completo de todas las personas que necesitan casa. Ese contexto vuelve la cifra más creíble, no menos útil.

La principal objeción se refiere al coste de la reforma. El borrador la descartaba diciendo, sin cálculo, que mantener el edificio vacío era «más caro que actuar». La versión final reconoce que el coste se desconoce y modifica la decisión solicitada. No pide aprobar la construcción inmediata, sino una votación para obtener un análisis estructural, intervalos de precios y opciones de financiación. La refutación responde ahora a la objeción en lugar de evitarla.

La voz también cambió. El boletín puede usar «recomendamos» para expresar la postura razonada del consejo. Reserva «deben» para la llamada directa al público, donde la acción es concreta: contactar con sus representantes y pedir apoyo en la votación. Repetir órdenes a lo largo del texto crearía una certeza que las pruebas todavía no han ganado.

La lista de publicación recoge cuatro salvaguardas. El artículo no afirmará que la propuesta solucionará la escasez. Identificará la fuente de la lista de espera. Reconocerá el coste de la obra. Describirá correctamente la votación como autorización de un estudio. Con esos cambios, el argumento tiene una tesis clara, responde con justicia a la objeción sobre el edificio vacío y propone una acción proporcionada.

El consejo aprobó la publicación después de comprobar que el titular, la apertura y el resumen para redes mantenían esos límites y no recuperaban la promesa exagerada del primer borrador.
        `,
      ),
    ],
  ),

  'c1-academic-professional': bilingualPair(
    [
      reading(
        'What the onboarding study can support',
        'executive research briefing',
        'translate a technical comparison into a decision without converting association into causation',
        `
Kenji begins the executive briefing with the result most likely to attract attention. In a fictional six-week study of 120 volunteer participants, completion was higher among people who chose the guided onboarding format than among those who selected the self-directed format. He then pauses before the leadership team can treat that difference as proof that guidance caused the improvement.

The study compared real behavior across two formats, so the association is useful. It can inform the next planning decision and identify a question worth testing. However, participants selected their own group. They were not randomly assigned. People who chose guidance may already have differed in motivation, available time, confidence, or prior experience before onboarding began. Those pre-existing differences could account for some of the completion gap.

“The association is useful for planning,” Kenji says, “but it does not establish that the format caused the difference.” For the researchers in the room, he describes the limitation as self-selection restricting causal inference. For executives, he adds a direct explanation: the two groups may have been different before the training started. Both statements protect the same boundary.

A director asks whether the higher completion rate resulted from the guided format. Kenji distinguishes the formulations. “Correlated with” fits the observational design. “Resulted in” makes a stronger causal claim that the study cannot support. The result is not worthless because it is inconclusive. It narrows the next question and offers a reasonable basis for a better test.

Kenji recommends a randomized pilot. Eligible volunteers would be assigned to one of the two formats, with the same content, time window, and completion definition. The team would also record prior experience and early engagement so that it could explain unexpected differences.

Leadership approves the pilot rather than rolling out guidance to everyone. The decision uses the first study without overstating it: the observed association justifies investigation, while the limitation determines the method of the next step. Kenji has translated technical caution into an actionable choice, not into a reason to avoid choosing.

He also states what the briefing cannot decide: whether guidance helps every participant equally. That question requires subgroup evidence the current sample was never designed to provide.
        `,
      ),
      reading(
        'Decision memorandum: randomized onboarding pilot',
        'research-to-policy decision memorandum',
        'record the study limitation, competing interpretations, and the design of a stronger follow-up test',
        `
Decision: conduct a randomized pilot before changing the organization’s onboarding format.

Evidence considered: a six-week fictional study followed 120 volunteers using either guided or self-directed onboarding. Completion was higher in the guided group. The observed relationship is relevant because both formats were used under ordinary conditions and completion was measured consistently. It is not a conclusive estimate of the format’s causal effect.

Methodological limitation: participants chose their own format. This self-selection means that the groups may have differed before onboarding began. A person who requests guidance might have more time, stronger commitment, less prior knowledge, or a different reason for joining. Any of those factors could affect completion. The available analysis cannot isolate the format from those pre-existing differences.

Interpretation: the accurate conclusion is that guided onboarding was correlated with higher completion in this sample. The memorandum does not state that guidance “resulted in” the difference. That wording would imply causation beyond the design. Equally, the limitation does not show that guidance had no effect. It means the size and cause of the difference remain uncertain.

Pilot design: invite eligible volunteers and randomly assign them to guided or self-directed onboarding. Keep learning content, access period, reminders, and the definition of completion equivalent. Record prior experience and initial availability before assignment. The primary outcome will be completion after six weeks; secondary outcomes will include time to first task, requests for help, and participant withdrawal.

Decision rule: if the randomized pilot shows a meaningful completion advantage without unacceptable withdrawal or support costs, leadership will consider broader guided onboarding. If the difference is small or inconsistent, it will investigate which participants benefit rather than impose one format.

Kenji will brief both the research and executive teams using language appropriate to each audience. Researchers will receive the analysis plan and limits to causal inference. Executives will receive the operational meaning: the first groups may have differed before training, so the next pilot must create comparable groups. This decision preserves the useful signal in the original study while refusing to call it a settled result.

The memorandum will be reviewed again when recruitment closes, because an unrepresentative volunteer pool could still limit how widely the new findings apply.
        `,
      ),
    ],
    [
      reading(
        'Lo que permite afirmar el estudio de incorporación',
        'presentación de investigación para directivos',
        'traducir una comparación técnica en una decisión sin convertir asociación en causalidad',
        `
Kenji abre la presentación con el resultado más llamativo. En un estudio ficticio de seis semanas con 120 participantes voluntarios, la finalización fue mayor entre quienes eligieron el formato guiado que entre quienes escogieron la modalidad autónoma. Después se detiene antes de que el equipo directivo interprete la diferencia como prueba de que la guía causó la mejora.

El estudio comparó comportamientos reales, de modo que la asociación resulta útil. Puede orientar la siguiente decisión y señalar una pregunta que merece comprobarse. Sin embargo, cada persona eligió su grupo; no hubo asignación aleatoria. Quienes solicitaron orientación quizá ya diferían en motivación, tiempo disponible, confianza o experiencia antes de empezar. Esas diferencias previas podrían explicar parte de la distancia entre los resultados.

«La asociación sirve para planificar —afirma Kenji—, pero no demuestra que el formato causara la diferencia». Ante las personas investigadoras, describe la limitación como una autoselección que reduce la inferencia causal. Para dirección, añade una explicación directa: los grupos quizá ya fueran distintos antes de la formación. Ambas formulaciones protegen el mismo límite.

Una directiva pregunta si la mayor finalización fue resultado del formato guiado. Kenji distingue las expresiones. «Se relacionó con» corresponde al diseño observacional. «Produjo» implica una causalidad que el estudio no puede sostener. El resultado no carece de valor por no ser concluyente. Acota la pregunta y justifica una prueba mejor.

Kenji recomienda un estudio piloto aleatorizado. Las personas voluntarias que cumplan los requisitos se asignarán a uno de los dos formatos con el mismo contenido, plazo y definición de finalización. El equipo registrará también la experiencia previa y la participación inicial para poder interpretar diferencias inesperadas.

La dirección aprueba el piloto en lugar de imponer de inmediato la modalidad guiada. La decisión utiliza el primer estudio sin exagerarlo: la asociación observada justifica investigar y la limitación determina el método del siguiente paso. Kenji convierte la cautela técnica en una elección práctica, no en una excusa para no decidir.

También aclara qué no puede resolverse todavía: si la orientación beneficia por igual a todos los perfiles. Esa pregunta exige datos por subgrupos que la muestra inicial nunca se diseñó para ofrecer.
        `,
      ),
      reading(
        'Memorando de decisión: estudio piloto aleatorizado',
        'memorando de investigación aplicada',
        'registrar la limitación del estudio, las interpretaciones posibles y el diseño de una prueba más sólida',
        `
Decisión: realizar un estudio piloto aleatorizado antes de cambiar el formato de incorporación de toda la organización.

Pruebas consideradas: un estudio ficticio de seis semanas siguió a 120 participantes voluntarios que usaron una modalidad guiada o autónoma. La finalización fue mayor en el grupo guiado. La relación observada es relevante porque ambos formatos funcionaron en condiciones habituales y se aplicó la misma medida. No constituye una estimación concluyente del efecto causal.

Limitación metodológica: cada participante escogió su formato. La autoselección implica que los grupos podían ser distintos antes de empezar. Quien solicita orientación quizá disponga de más tiempo, tenga un compromiso mayor, cuente con menos experiencia o persiga otro objetivo. Cualquiera de esos factores puede influir en la finalización. El análisis disponible no separa el formato de esas diferencias previas.

Interpretación: la conclusión exacta es que, en esta muestra, la incorporación guiada se relacionó con una finalización mayor. El memorando no afirma que la guía «produjera» la diferencia, pues esa expresión atribuiría causalidad más allá del diseño. A la vez, la limitación tampoco demuestra que el formato carezca de efecto. Su causa y magnitud siguen siendo inciertas.

Diseño del piloto: invitar a personas que cumplan los requisitos y asignarlas al azar a una modalidad. Mantener equivalentes el contenido, el periodo de acceso, los recordatorios y la definición de finalización. Registrar experiencia y disponibilidad antes de la asignación. El resultado principal será la finalización tras seis semanas; también se observarán el inicio de la primera tarea, las solicitudes de ayuda y el abandono.

Regla de decisión: si el piloto muestra una ventaja relevante sin un aumento inaceptable del abandono o del coste de soporte, dirección estudiará ampliar la modalidad guiada. Si la diferencia es pequeña, analizará qué perfiles se benefician en vez de imponer un solo formato.

Kenji informará con distinto grado de detalle a cada audiencia. Investigación recibirá el plan y los límites; dirección, su consecuencia operativa: como los grupos iniciales podían diferir antes de la formación, la siguiente prueba debe hacerlos comparables. Así se conserva la señal útil sin convertirla en un resultado definitivo.

El memorando se revisará cuando termine la selección, pues una muestra voluntaria poco representativa todavía podría limitar el alcance de los hallazgos.
        `,
      ),
    ],
  ),
  'c1-humor': {
    en: [
      {
        title: 'Who Is the Joke On?',
        genre: 'arts magazine rehearsal report',
        purpose: 'report how a comedy ensemble revised a story for a multicultural audience',
        text: `The first laugh at Thursday’s rehearsal came from an accident. Bea walked onstage, waited for the room to settle, and discovered that the microphone was still switched off. “At least the furniture can hear me,” she said, and the cast laughed before the technician had time to apologize. That small rescue became the model for a harder decision later in the session: how to preserve a comic surprise without turning a new audience into the object of the joke.

Bea had brought a story that had worked at a neighborhood show. In it, she described finishing what she thought was a brilliant monologue and facing complete silence. Her old ending was that the audience had been “overwhelmed by genius.” Among friends who knew her stage persona, the boast sounded transparently absurd. At the multicultural workshop, however, two rehearsal listeners heard something else. One thought Bea was accusing the audience of being too slow to understand. The other was unsure whether the silent crowd, the performer, or the unfamiliar setting was meant to be ridiculous.

The problem was not the silence itself. The pause before Bea’s last line created useful tension, and the reversal still had comic energy. The problem was the target of the irony. Without the shared history that made Bea’s arrogance obviously theatrical, the line could land as criticism of people who lacked the original context. The room tested several alternatives. “The audience missed it” was quickly rejected because it assigned blame. “My genius required subtitles” still placed the burden on the listeners. Then Bea tried: “I delivered the punchline to the furniture, and the furniture maintained professional discretion.”

That version changed the moral geometry of the story. Bea, not the crowd, had misjudged the moment. The long pause remained, but now it exposed her confidence rather than the audience’s supposed failure. The two listeners who had raised the concern both recognized the intention immediately. One suggested trimming the second half, so Bea settled on the cleaner line she had improvised at the beginning: “I delivered the punchline to the furniture.”

The workshop did not produce a rule that comedy must avoid discomfort. Several performers defended jokes that confront power or make an audience briefly uneasy. Their practical question was narrower: if the comic target is ambiguous, does the ambiguity enrich the joke or merely send harm in the wrong direction? In Bea’s case, the answer was clear. The revised version kept the pause and the reversal, removed the insulting implication, and made her own misplaced certainty the source of the laugh.`,
      },
      {
        title: 'Notes for Tonight’s Version',
        genre: 'performer’s production notebook',
        purpose: 'document the choices behind a revised live comedy routine',
        text: `Venue: Harbor Room. Mixed audience, many first-time visitors. Keep the opening conversational and do not assume anyone saw the earlier neighborhood set.

Story setup: I arrive at a tiny community hall with a twelve-minute monologue and the confidence of someone who has confused rehearsal applause with international acclaim. Describe the lights, the folding chairs, and the person in the front row unwrapping a sweet at the exact rhythm of my sentences. Let those details establish that I am monitoring everyone instead of listening to my own performance.

Critical beat: after the imaginary final line, hold the silence for two full counts. Do not rush to protect myself. The pause is where the audience first expects applause and then realizes that my certainty is about to collapse. The comic surprise must land on me, not on people who lack the context of the original show.

Cut the old phrase about everyone being “overwhelmed by genius.” It once read as self-mockery because regulars knew the boast was my costume. In a room without that history, it can sound as though I believe the crowd failed a test. The rehearsal feedback was consistent: two listeners could not identify the target of the irony. If they have to decide whether I am mocking them, the reversal arrives too late.

Also cut “they missed it.” That wording quietly turns my bad delivery into their deficiency. Replace it with: “I delivered the punchline to the furniture.” Look at the empty chair beside the microphone on “furniture.” If the laugh needs another beat, add, “The chair gave me notes afterward,” but only if the room is already with me. The shorter line is stronger and keeps responsibility where it belongs.

Performance note: preserve the original rhythm. Setup, confident finish, silence, glance, admission. Respecting the boundary does not mean explaining the joke or apologizing inside it. The repair should be structural: make the performer the comic target, then trust the audience to see the reversal.

After the show, ask the front-of-house volunteers what they heard rather than whether they “liked” it. Useful questions: Did the boast sound sincere? When did you know who was being mocked? Did the silence feel tense in a productive way? Do not defend the old line before hearing the answers.

Final stance for the set: the audience owes me attention, not agreement and certainly not familiarity with my private references. I owe them enough framing to know where the joke is aimed. Tonight’s version keeps the risky confidence, the pause for effect, and the sudden fall. It removes the suggestion that strangers are foolish for not carrying my history into the room.`,
      },
    ],
    es: [
      {
        title: 'El chiste cambió de dirección',
        genre: 'crónica cultural',
        purpose: 'narrar la revisión de un número cómico ante un público nuevo',
        text: `El ensayo empezó con una sala demasiado iluminada y seis sillas vacías en primera fila. Bea contó la historia que solía cerrar sus actuaciones de barrio: después de un monólogo que ella consideraba brillante, el público guardaba un silencio absoluto. En la versión antigua, ella interpretaba aquel silencio como prueba de que todos habían quedado «abrumados por su genio». Entre quienes conocían su personaje, la exageración funcionaba como una burla de sí misma. Nadie confundía la grandilocuencia con una opinión real.

El taller reunía esta vez a intérpretes y oyentes de procedencias muy distintas. Dos personas invitadas a escuchar el ensayo se detuvieron en el mismo punto. La primera creyó que Bea culpaba al público de no haber entendido. La segunda no supo quién era el blanco de la ironía: ¿la artista pretenciosa, la gente callada o quienes no compartían el contexto original? La frase que antes parecía una confesión de fracaso empezaba a sonar como un desprecio.

Bea no quiso eliminar la incomodidad ni convertir el relato en una explicación. Defendió la pausa larga antes del remate porque allí nacía la expectativa. También quería conservar el giro: la narradora debía pasar de la seguridad absoluta al reconocimiento de que algo había salido mal. Su criterio fue concreto: «El giro cómico debe recaer en mí, no en quienes no conocen la historia anterior».

El grupo probó alternativas en voz alta. «El público no lo entendió» fue la primera en caer, porque atribuía la culpa sin disimulo. «Mi humor era demasiado avanzado» repetía el mismo problema con otra envoltura. Entonces Bea miró las sillas vacías y dijo: «Le conté el remate a los muebles». La sala se rió de inmediato. La nueva imagen no pedía juzgar a nadie: mostraba a una artista tan encerrada en su actuación que había perdido contacto con las personas presentes.

La revisión fue mínima en palabras, pero profunda en dirección. Se mantuvieron el silencio, la mirada orgullosa y la caída final. Desapareció la implicación ofensiva. Los dos oyentes que habían señalado la ambigüedad identificaron ahora con claridad que Bea era el blanco del chiste.

Al terminar, una intérprete resumió el trabajo sin convertirlo en censura: un chiste puede incomodar y seguir siendo preciso. La pregunta no es si alguien se sentirá siempre cómodo, sino si la tensión golpea al objetivo que la artista eligió. Bea salió del taller con el mismo relato y otra responsabilidad. Ya no esperaba que un público desconocido adivinara su intención; había colocado esa intención dentro de la propia escena.`,
      },
      {
        title: 'Carta antes del estreno',
        genre: 'carta de una directora artística a su elenco',
        purpose: 'fijar límites creativos y decisiones escénicas para una función',
        text: `Equipo:

Mañana presentamos el programa ante una sala que no conoce nuestros códigos internos. Eso no exige rebajar la comedia, pero sí obliga a mirar con cuidado dónde colocamos cada golpe. Quiero dejar por escrito la decisión sobre la historia de Bea para que iluminación, sonido y dirección trabajemos con la misma intención.

La estructura se conserva. Bea entra convencida de haber triunfado, termina su monólogo imaginario y espera. Dejaremos dos segundos completos de silencio. La luz no buscará al público; permanecerá sobre ella. Ese detalle importa porque la escena no trata de demostrar que la gente «no entendió», sino de revelar la distancia entre la seguridad de la intérprete y lo que realmente ocurrió.

En el ensayo, dos oyentes señalaron que la frase sobre quedar «abrumados por su genio» podía sonar como una crítica a la sala. Su comentario no fue una petición de eliminar la ironía. Fue información sobre su dirección: sin el contexto de las actuaciones anteriores, el blanco quedaba borroso. La versión de mañana sustituye esa frase por «Le conté el remate a los muebles». Bea dirigirá la mirada a la fila de sillas, no a una persona concreta.

La elección mantiene la pausa con efecto cómico y el giro final. Además, desplaza el fracaso hacia quien puede asumirlo dentro de la ficción. Una frase como «el público no lo entendió» atribuye la culpa a personas que apenas acaban de conocer el personaje. La imagen de los muebles, en cambio, presenta a Bea como alguien que actuó de espaldas a la realidad y luego tuvo que reconocerlo.

No añadiremos una disculpa después del remate. Si la escena está bien construida, no hará falta explicar la ética del cambio. Tampoco señalaremos a ninguna cultura como especialmente sensible. El problema no pertenece a un grupo concreto; aparece cuando una referencia compartida en una sala se traslada a otra sin ofrecer las señales necesarias.

Durante el coloquio posterior, recogeremos impresiones sobre el momento exacto en que se entiende la ironía. Escuchemos las respuestas antes de justificar decisiones. Si alguien percibe aún una implicación ofensiva, revisaremos el encuadre, el gesto o el ritmo.

Nuestro límite creativo es sencillo: podemos tensar la relación con el público, pero no pedirle que acepte una culpa inventada para que funcione una broma. La sorpresa debe abrir una perspectiva, no castigar a quien carece del contexto original. Mañana la historia seguirá siendo atrevida, y Bea seguirá cayendo desde muy alto. Solo nos aseguraremos de que caiga ella.`,
      },
    ],
  },
  'c1-implicit-meaning': {
    en: [
      {
        title: 'Re: May Launch',
        genre: 'professional email exchange',
        purpose: 'manage an indirect refusal while preserving a partnership',
        text: `From: Owen Price
To: Lina Moreau
Subject: Confirming the May launch

Lina,

Thank you again for the productive design sessions. Our team can reserve the week of 12 May for the partnership launch, but we need a final commitment by Friday. If May works for you, I will send the implementation calendar and assign the support staff.

Best,
Owen

—

From: Lina Moreau
To: Owen Price
Subject: Re: Confirming the May launch

Owen,

May is certainly ambitious; I’m not sure this is the right moment for us. The concept remains interesting, and I would be glad to keep the conversation open. I hope you understand that several priorities are moving at once.

Warm regards,
Lina

—

From: Owen Price
To: Internal Partnerships Team
Subject: Interpretation before I reply

Lina has not written the word “no,” but I do not think she is asking for a more detailed May plan. Her earlier messages were enthusiastic about the concept, while also noting that their current-quarter budget had not been approved. In that context, “ambitious” appears to soften a refusal of the timing. “Not the right moment” reinforces that reading.

I would describe her position as hesitant rather than unwilling. “Unwilling” would suggest a firm rejection of the partnership itself, and the evidence does not support that conclusion. I plan to acknowledge that May may not be workable and offer a low-pressure next step for the following quarter. Please do not reserve staff until she accepts a date.

Owen

—

From: Owen Price
To: Lina Moreau
Subject: Re: Confirming the May launch

Lina,

I understand that May may not be workable. We will release the provisional dates rather than hold you to a decision without an approved window. Would a short planning call for the next quarter be useful? We could review scope and likely costs without asking either team to commit to a launch date.

If even that is premature, I am happy to wait until your priorities are clearer. The idea is worth pursuing when the conditions are right.

Best,
Owen

—

From: Lina Moreau
To: Owen Price
Subject: Re: Confirming the May launch

Thank you for reading the situation accurately. A May launch is not possible for us, but a thirty-minute planning call in late June would be useful. By then I should know whether the next-quarter budget can support a pilot.

I appreciate that you offered an alternative without treating my earlier note as a request to be persuaded.

Lina`,
      },
      {
        title: 'When “Ambitious” Means “Not Now”',
        genre: 'partnership risk memo',
        purpose: 'explain a cautious interpretation and recommend a proportionate response',
        text: `Decision requested: Should the partnerships team continue preparing a May launch with Lina Moreau’s organization?

Recommendation: No. Treat the latest message as an indirect refusal of the proposed timing, release the reserved dates, and offer a short planning conversation for the next quarter.

The wording requires interpretation because Lina does not issue a direct refusal. She calls May “certainly ambitious” and says she is “not sure this is the right moment for us.” In isolation, ambitious can express admiration or warn that a schedule is unrealistic. The second clause, combined with the history of the exchange, makes the cautionary meaning more likely. Previous messages show genuine interest in the partnership, but they also confirm that no budget has been approved for the current quarter.

It would therefore be a mistake to answer with a longer May implementation plan. That response would treat her hesitation as a technical question when the obstacle is authorization and timing. It could also force her to state a sharper refusal, creating unnecessary friction.

Owen reads the evidence carefully. He distinguishes “hesitant,” an uncertain stance, from “unwilling,” a firmer conclusion the evidence does not support. Lina’s continued interest and willingness to keep the conversation open weigh against that stronger conclusion. The distinction matters operationally: the team should stop current launch preparation without closing the relationship.

Owen’s proposed reply follows that interpretation. It acknowledges that May may not be workable, removes pressure by releasing the provisional dates, and asks whether a brief next-quarter planning call would help. The offer is concrete enough to preserve momentum but limited enough to be declined without embarrassment. It also gives Lina a way to confirm the inferred meaning.

Risk: Indirect language can be overread. A cautious phrase does not always hide a refusal, and cultural or personal style may affect how direct a writer chooses to be. The response should therefore test the interpretation rather than announce it as fact. “I understand that May may not be workable” leaves room for correction. “Since you have rejected the launch” would claim more certainty than the message provides.

Outcome sought: a clear status for May and permission, if welcome, to revisit the partnership after the budget cycle. No staff should be assigned and no public date should be announced until Lina gives an explicit commitment.`,
      },
    ],
    es: [
      {
        title: 'Nota de decisión: colaboración de mayo',
        genre: 'informe interno de alianzas',
        purpose: 'interpretar una negativa indirecta y orientar la siguiente acción',
        text: `Asunto: situación de la colaboración propuesta para mayo

Decisión recomendada: liberar las fechas reservadas y ofrecer una conversación breve para el próximo trimestre.

Owen pidió a su colaboradora un compromiso definitivo para iniciar la alianza en mayo. La respuesta fue cortés, pero no confirmó el calendario: «Mayo es sin duda ambicioso; no estoy segura de que sea nuestro momento». Añadió que la idea seguía pareciéndole interesante y que deseaba mantener abierta la conversación.

La frase admite más de una lectura si se separa del contexto. «Ambicioso» puede expresar entusiasmo ante un plan exigente o puede indicar que el plazo no es realista. Aquí aparece junto a «no estoy segura de que sea nuestro momento», una formulación que reduce la probabilidad de que la remitente espere simplemente un plan más detallado. Los correos anteriores aportan otra pieza decisiva: existe interés por el proyecto, pero el presupuesto del trimestre actual todavía no ha sido aprobado.

Por tanto, conviene leer el mensaje como un rechazo cortés de la fecha, no como una negativa firme a toda colaboración. La postura parece vacilante: hay razones para aplazar y quizá incertidumbre sobre los recursos. Calificarla de reacia sería más tajante y atribuiría una oposición que las pruebas no permiten. Esa diferencia determina la respuesta. Hay que detener la preparación de mayo, pero no cerrar la puerta al futuro.

Owen no debería insistir con nuevas ventajas ni enviar un calendario más complejo. Hacerlo obligaría a la otra parte a rechazar de nuevo y convertiría una señal diplomática en un conflicto innecesario. La mejor opción es comprobar la interpretación con una frase abierta: «Entiendo que mayo quizá no sea viable». Así reconoce el subtexto sin presentarlo como una certeza absoluta.

Después puede ofrecer una alternativa de bajo coste: una llamada corta para planificar el próximo trimestre. La invitación debe aclarar que no supone un compromiso de lanzamiento y que también puede posponerse. De ese modo, la colaboradora conserva espacio para corregir la lectura, aceptar el contacto o pedir más tiempo.

Hasta recibir una confirmación explícita, no se asignará personal, no se comunicarán fechas y no se contabilizará el proyecto en las previsiones de mayo. El objetivo inmediato no es obtener un sí, sino responder con tacto a lo que probablemente significa «ahora no» y proteger una relación que aún puede avanzar cuando exista presupuesto.`,
      },
      {
        title: 'Una respuesta que deja espacio',
        genre: 'correo profesional con comentario editorial',
        purpose: 'proponer una alternativa sin presionar a la otra parte',
        text: `Para: Lina Moreau
Asunto: Próximos pasos

Lina:

Entiendo que mayo quizá no sea viable. Liberaremos las fechas provisionales para que ninguno de los equipos tenga que trabajar con una decisión pendiente.

¿Serviría una breve llamada a finales de junio para planificar el próximo trimestre? Podríamos revisar el alcance y una estimación de recursos, sin asumir todavía una fecha de lanzamiento. Si ese momento también resulta prematuro, podemos retomar la conversación cuando el presupuesto y las prioridades estén más claros.

La propuesta nos sigue interesando y preferimos avanzar cuando existan condiciones reales para hacerlo bien.

Un saludo,
Owen

Comentario para el expediente:

Este correo responde a una vacilación expresada mediante insinuaciones, no a una negativa literal. Lina había mostrado entusiasmo en intercambios anteriores, pero también había explicado que el presupuesto del trimestre no estaba aprobado. Cuando ahora llama «ambicioso» al calendario y dice que no es el momento adecuado, la combinación señala un problema de oportunidad más que una petición de información.

La primera frase evita dos extremos. No afirma «has rechazado mayo», porque esa conclusión sería más firme que las palabras recibidas. Tampoco finge que el calendario sigue abierto. «Entiendo que mayo quizá no sea viable» expone la interpretación y, gracias a «quizá», permite que Lina la corrija.

La decisión de liberar las fechas convierte esa lectura en una acción respetuosa. Mantener personal bloqueado mientras se exige una confirmación podría parecer una forma de presión. Cancelar toda conversación, en cambio, confundiría una postura vacilante con una falta definitiva de interés.

La llamada propuesta para finales de junio tiene un propósito limitado. No busca volver a vender el proyecto ni obtener un compromiso encubierto. Sirve para comprobar si el siguiente trimestre ofrece una ventana posible. La frase sobre alcance y recursos reconoce la causa práctica del aplazamiento: sin presupuesto aprobado, una fecha concreta no es creíble.

También se incluye una salida clara: esperar. Una alternativa solo es diplomática si la otra persona puede rechazarla sin pagar un coste social. Por eso el mensaje no termina con una fecha cerrada ni con una lista de tareas.

La respuesta final de Lina confirmó la interpretación. Indicó que mayo no era posible y aceptó una llamada de treinta minutos en junio, cuando esperaba conocer la situación presupuestaria. Agradeció expresamente que Owen no tratara su nota como una invitación a persuadirla. La alianza quedó aplazada, no rota.`,
      },
    ],
  },
  'c1-high-stakes-speaking': {
    en: [
      {
        title: 'Review Meeting: Handoff Delays',
        genre: 'facilitated performance-review transcript',
        purpose: 'address repeated missed commitments without escalating blame',
        text: `Valeria: I want to discuss the last three handoffs. Each arrived after the agreed checkpoint, and the most recent file left the review team with less than one day to check the work. When files arrive after that point, they have to choose between speed and accuracy.

Team lead: We are being blamed for every delay. Our workload changed twice this month, and some of the source material came late to us.

Valeria: I hear that the workload changed, and I am not saying your team caused every delay. I still need advance notice when a commitment is likely to slip. Without that notice, the review team cannot move people or renegotiate the deadline.

Team lead: Calling this a pattern makes us sound unreliable. We have delivered plenty of work on time.

Valeria: You are right that “unreliable” would be a global judgment, and I am not using it. My observation is narrower: the last three handoffs missed the time we agreed. I can verify those dates. I would like us to focus on what would prevent the same impact next time.

Team lead: The immediate problem is that only one person can approve the files. When she is pulled into another project, everything waits.

Valeria: Then we need a backup owner. Could someone else approve routine cases when the primary owner is unavailable?

Team lead: Yes, but that person would need access and a short briefing. I can nominate Diego.

Valeria: Good. I also propose a 24-hour warning whenever the checkpoint is at risk. The warning does not need a complete explanation. It needs the expected delay and the name of the person managing it.

Team lead: Twenty-four hours may not always be possible if a source file arrives the same day.

Valeria: In that case, send the warning as soon as the risk becomes visible. The principle is that the review team should not discover the delay by waiting for a file that never arrives.

Team lead: That is fair. I also want the record to show when our inputs are late, so the missed handoff is not treated as an isolated failure by my team.

Valeria: Agreed. We can add a field for the source-file arrival time. That gives us a verifiable timeline rather than competing impressions.

Facilitator: I have three actions: Diego becomes backup owner after access is approved; the delivery team sends a warning at least 24 hours ahead when possible, or immediately when the risk appears; and both teams review the next two handoffs together. Is that accurate?

Valeria: Yes.

Team lead: Yes. I feel better with the workload recognized and the expectation stated clearly.

Valeria: I do too. The purpose is not to assign a permanent label. It is to protect the review window and make the next commitment more reliable.`,
      },
      {
        title: 'Follow-through Agreement After the Review',
        genre: 'managerial action memo',
        purpose: 'record observable impact, boundaries, and a repair plan',
        text: `Context

Three consecutive project handoffs reached the review team after the agreed checkpoint. The latest arrived with fewer than twenty-four hours remaining before release. This compressed the review window and forced a choice between completing all checks and meeting the public deadline.

What was said

Valeria says, “When the files arrive after the checkpoint, the review team has to choose between speed and accuracy.” The team lead responds defensively: “We are being blamed for every delay.” He then notes changes in workload and late source material.

Valeria’s stance combines recognition and boundary: “I hear that the workload changed; I still need advance notice when a commitment will slip.” She explicitly rejects the label “unreliable.” She replaces “you are unreliable,” a global judgment, with “the last three handoffs missed the agreed time,” a verifiable observation.

Agreement

First, the delivery team will give a 24-hour warning when a handoff is at risk. If the risk becomes visible later, the warning will be sent immediately. It will state the likely delay and the person responsible for the response.

Second, Diego will serve as backup owner for routine approvals after receiving access and a briefing. The primary owner remains accountable for complex exceptions, but work should no longer stop entirely during her absence.

Third, the tracking sheet will record when source files arrive. This makes dependencies visible and prevents either team from relying on memory or broad claims about responsibility.

Fourth, Valeria and the team lead will review the next two handoffs. The purpose of those reviews is to test whether the warning and backup arrangements protect the review window, not to reopen the original dispute.

Standard going forward

Recognition of workload does not remove the need to communicate risk. Equally, a missed commitment does not justify a global judgment about a person or team. Future conversations should separate three questions: What occurred? What impact did it have? What support or boundary is needed now?

Success will mean that reviewers receive the agreed time or receive enough warning to renegotiate it. If the next two handoffs still arrive late without notice, the managers will reconsider ownership and capacity. If the new process works, it will become the standard for other cross-team deliveries.`,
      },
    ],
    es: [
      {
        title: 'Conversación con límites claros',
        genre: 'guion de mediación laboral',
        purpose: 'reconducir una evaluación difícil hacia hechos y acuerdos',
        text: `Valeria: Quiero revisar los tres últimos traspasos. Llegaron después de la hora acordada y el más reciente dejó menos de un día para la revisión. Cuando los archivos llegan después del control, el equipo tiene que elegir entre rapidez y precisión.

Responsable: Nos culpan de todos los retrasos. La carga cambió varias veces y parte del material también nos llegó tarde.

Valeria: Entiendo que la carga cambió y no afirmo que su equipo haya causado cada demora. Aun así, necesito aviso previo cuando un compromiso corra riesgo de incumplirse. Sin ese aviso, revisión no puede reorganizar a las personas ni negociar otro plazo.

Responsable: Si se habla de tres casos seguidos, parece que nos consideran poco fiables.

Valeria: No quiero convertir los hechos en una etiqueta. «No son fiables» sería un juicio global sobre el equipo. Lo que puedo sostener es que los tres últimos traspasos no respetaron la hora registrada. Es una observación verificable y podemos examinar sus causas.

Responsable: Solo una persona aprueba los archivos. Cuando la asignan a otra urgencia, el proceso se detiene.

Valeria: Entonces necesitamos una persona suplente para los casos rutinarios. ¿Quién podría asumirlos con acceso y una breve preparación?

Responsable: Diego. Puede hacerlo si recibe los permisos esta semana.

Valeria: De acuerdo. Propongo además un aviso con 24 horas de antelación cuando vean que el control está en riesgo. Basta con indicar el retraso previsto y quién lo está gestionando.

Responsable: A veces conoceremos el problema el mismo día.

Valeria: En ese caso, avisen en cuanto aparezca. El límite es que el equipo de revisión no debe descubrir el retraso esperando un archivo que no llega.

Responsable: Quiero que también conste cuándo recibimos tarde el material de origen.

Valeria: Me parece razonable. Añadiremos esa hora al registro para distinguir impresiones de hechos.

Mediadora: Resumo los acuerdos. Diego será responsable suplente una vez que tenga acceso. Habrá un aviso de 24 horas siempre que sea posible y, si no, un mensaje inmediato al detectar el riesgo. Los dos equipos revisarán juntos los dos traspasos siguientes.

Responsable: Correcto. Necesitaba que se reconociera la carga, pero ahora entiendo la expectativa.

Valeria: Y yo necesitaba que el impacto no quedara oculto. Podemos reconocer ambos elementos sin culparnos. Revisaremos el proceso, no el valor personal de nadie.`,
      },
      {
        title: 'Acuerdo de seguimiento',
        genre: 'acta de compromisos operativos',
        purpose: 'convertir una conversación tensa en responsabilidades comprobables',
        text: `Fecha: 18 de septiembre
Participantes: Valeria, responsable del equipo de entrega y mediadora de Personas

Situación observada

Los tres últimos traspasos se completaron después del punto de control acordado. En el caso más reciente, el equipo receptor dispuso de menos de un día para revisar. La consecuencia fue una elección inaceptable entre cumplir el calendario y comprobar el trabajo con la precisión habitual.

Durante la conversación, Valeria dice: «Cuando los archivos llegan después del control, el equipo debe elegir entre rapidez y precisión». El responsable responde a la defensiva: «Nos culpan de todos los retrasos». Después explica que la carga ha aumentado y que algunos materiales de origen llegaron tarde. La postura de Valeria combina reconocimiento y límite: «Entiendo que cambió la carga; aun así, necesito aviso previo cuando un compromiso corra riesgo de incumplirse».

Lenguaje acordado

Las partes evitarán juicios globales. Sustituye «no son fiables», un juicio global, por «los tres últimos traspasos no respetaron la hora acordada», una observación verificable. También se anotará la llegada de los insumos para que las dependencias sean visibles.

Acciones

1. El equipo de entrega enviará un aviso con 24 horas de antelación cuando prevea un retraso. Si el riesgo surge más tarde, avisará en cuanto lo detecte.

2. Cada aviso incluirá el plazo estimado y el nombre de la persona responsable del seguimiento.

3. Diego será el responsable suplente para aprobaciones rutinarias. Recibirá permisos y orientación antes del próximo punto de control.

4. Valeria y el responsable revisarán juntos los dos traspasos siguientes. Comprobarán si el mecanismo de aviso conserva un plazo de revisión suficiente y si la suplencia evita bloqueos.

Límite y apoyo

Reconocer una carga extraordinaria no elimina la obligación de comunicar. Del mismo modo, pedir cumplimiento no autoriza a descalificar a un equipo. Si falta capacidad, la dirección deberá priorizar trabajo o ajustar fechas; no se compensará el problema reduciendo en silencio el tiempo de control de calidad.

Resultado esperado

El acuerdo se considerará cumplido cuando los dos próximos archivos lleguen a tiempo o exista información suficiente para reorganizar la revisión. Después se decidirá si estas medidas pasan a formar parte del proceso habitual. Cualquier cambio adicional se basará en el registro compartido, no en acusaciones generales.`,
      },
    ],
  },
  'c2-native-like-nuance': {
    en: [
      {
        title: 'Why the Profile Says “Reserved”',
        genre: 'editorial style memorandum',
        purpose: 'justify a precise lexical choice in a sensitive public profile',
        text: `Question

How should the profile characterize Minister Elian Ward’s manner without confusing privacy, fear, caution, and reluctance?

Evidence in the interview

Ward answers policy questions in full and challenges two of the interviewer’s assumptions. He speaks confidently at public events and shows no difficulty addressing large audiences. When questions turn to his family, childhood, or private routines, he gives brief factual answers and redirects the conversation. Before disagreeing, he often pauses, but the disagreement that follows is direct. The observable pattern is selective privacy, not general social anxiety.

Options considered

“Shy” is inaccurate. It ordinarily suggests discomfort or inhibition in social settings, yet the record shows confidence in public. Choosing it would import a trait the interview does not demonstrate.

“Guarded” is plausible but carries a self-protective undertone. It can imply that Ward expects danger, distrusts the interviewer, or is deliberately concealing something. Any of those motives may be possible, but none is established. The word would invite readers to infer an interior strategy from external behavior.

“Reticent” is useful when someone is reluctant to speak about a particular matter. We could accurately write that Ward was reticent about the pending inquiry, because he repeatedly declined to discuss it. It is less suitable as the general description of his manner: on policy, he is expansive and direct.

“Reserved” names a neutral preference for privacy and restraint. It fits the repeated behavior without inventing a motive. It also allows the profile to draw the important contrast between personal and public speech.

Register and voice

In a warmer magazine feature, “quietly self-possessed” could add admiration. The phrase suggests calm confidence and gives the sentence a more interpretive voice. Our brief, however, is a neutral profile for the public-affairs desk. “Reserved” is more controlled and easier to connect to cited examples.

Decision

Use: “Reserved in personal matters but direct on policy, Ward paused before disagreeing and then stated his objections without qualification.”

The contrast must remain intact. A shorter sentence—“Ward is reserved”—would flatten two different behaviors into one personality label. The approved wording reports where the reserve appears and where it does not.

Editorial principle

Near-synonyms are not decorative alternatives. Each carries a different claim about conduct, motive, or evaluation. When the evidence supports behavior but not motive, select the word that makes the smallest warranted inference. If a warmer tone is required later, it should be introduced transparently through the feature’s voice, not smuggled into a supposedly neutral description.

The same discipline applies to headlines and captions, where context is thinner and labels travel farther than the article. Use the approved contrast in promotional copy rather than shortening it to “a reserved leader.” A concise format does not license a broader psychological claim. If the full distinction will not fit, describe an action instead of compressing the person into an adjective.`,
      },
      {
        title: 'Private in Person, Unambiguous on Policy',
        genre: 'published long-form profile excerpt',
        purpose: 'portray a public figure with nuance while separating observation from inference',
        text: `Elian Ward arrives seven minutes early and chooses the chair farthest from the window. He places his phone face down, asks whether the recorder is running, and waits for the first question with his hands loosely folded. The gestures could be made to carry any number of stories: discipline, distrust, weariness, even stagecraft. Ward offers no help in choosing among them, and it would be unfair to pretend that he does.

On public policy, he is anything but elusive. Asked about the proposed transit levy, he lists the costs he believes its authors have underestimated. When challenged on his own figures, he turns to an annotated folder and names the assumptions behind them. His disagreement is preceded by a long pause, but not softened after it. “I understand why the average looks attractive,” he says. “I do not think the average describes the neighborhoods that will carry the highest burden.”

The temperature changes when the conversation moves toward his private life. Ward confirms that he grew up near the northern rail line, declines to name relatives, and offers no anecdotes about home. He is reserved in personal matters, a preference that remains consistent even when the questions are benign. Calling him shy would conflict with the ease he displays before a chamber full of reporters. Calling him guarded would suggest a defensive motive that the interview cannot establish.

There is one subject on which a stronger word fits. Ward is reticent about the pending procurement inquiry. Three differently framed questions produce the same answer: he will not comment while documents are under review. The reluctance is specific and visible. It should not be expanded into a theory about his entire character.

A colleague later describes him as “quietly self-possessed,” a warmer phrase than this newspaper would normally place in its own voice. The admiration is the colleague’s, and it tells us something about how Ward is perceived within his office. From the reporter’s chair, the more defensible portrait is one of contrast. He protects personal information with economy, yet treats a policy challenge as an invitation to be exact.

Near the end, Ward is asked whether his pauses are a tactic. For the first time, he laughs. “Usually they mean I am trying not to answer a different question from the one you asked.” The reply is revealing, though not because it unlocks a hidden personality. It confirms the pattern available throughout the hour: restraint where he considers disclosure unnecessary, precision where public decisions require it.

After the recorder is switched off, Ward remains to check one quotation about the levy. He does not ask to soften the disagreement or remove the criticism of his figures. His only correction concerns the source of a percentage. The distinction persists beyond performance: private about what belongs to him alone, exacting about information that will shape a public argument.`,
      },
    ],
    es: [
      {
        title: 'Tres palabras para un mismo silencio',
        genre: 'transcripción de una mesa de estilo',
        purpose: 'resolver una discrepancia editorial sobre matiz, voz y evidencia',
        text: `Theo: Tenemos que cerrar el perfil. La frase actual dice que la ministra es tímida y tarda en responder cuando discrepa.

Editora de política: «Tímida» me parece una inferencia excesiva. En las comparecencias habla con seguridad y sostiene intercambios difíciles. Lo que evita son las preguntas sobre su vida privada.

Editora de estilo: Podríamos usar «cautelosa».

Theo: «Cautelosa» introduce un posible motivo de autoprotección. Quizá se protege, pero la entrevista no lo demuestra. Solo vemos que revela poca información personal, responde con cuidado y hace pausas antes de disentir.

Editora de política: ¿Y «reticente»?

Theo: Sirve si indicamos respecto de qué. Fue reticente a pronunciarse sobre la investigación en curso: rechazó tres preguntas concretas. Como descripción general, tampoco encaja. Sobre políticas públicas fue directa y detallada.

Editora de estilo: Entonces «reservada» describe una preferencia neutral por la privacidad.

Theo: Exacto. Nombra el patrón observable sin inventar un motivo. La frase necesita además el contraste, porque «es reservada» por sí sola la haría parecer contenida en todos los ámbitos.

Editora de política: Propongo: «Reservada en asuntos personales, pero directa sobre políticas, la ministra hizo una pausa antes de rechazar la premisa».

Theo: Funciona para una nota neutra. En un perfil más cálido podríamos decir «serena y segura de sí misma», pero esa formulación añade admiración y construye otra voz.

Editora de estilo: ¿Podemos atribuir esa frase a su jefa de gabinete? Ella la usó en la entrevista.

Theo: Sí, siempre que quede claro quién evalúa. En nuestra narración conservamos «reservada». En una cita, la valoración de la jefa aporta una perspectiva legítima sin presentarse como hecho objetivo.

Editora de política: Me preocupa que «reservada» se lea como fría.

Theo: El contexto corrige esa lectura. Después contamos que escucha una objeción completa, reconoce el punto de la otra persona y responde sin rodeos. La conducta concreta debe sostener el adjetivo y limitar sus asociaciones.

Editora de estilo: Queda documentado: descartamos «tímida» porque contradice su seguridad pública; evitamos «cautelosa» porque sugiere defensa; reservamos «reticente» para un asunto específico. Elegimos «reservada en asuntos personales, pero directa sobre políticas».

Theo: Añadamos esa justificación al expediente. El matiz no consiste en buscar una palabra elegante. Consiste en decidir exactamente qué afirmamos sobre una persona y qué no estamos autorizados a afirmar.

Editora de política: Falta revisar el titular. Ahora dice «La tímida ministra que desafía al consejo».

Theo: Cambiémoslo. En un titular hay menos contexto y la etiqueta pesa todavía más. Propongo «Privada sobre su vida, directa ante el consejo».

Editora de estilo: Es más largo, pero describe acciones y conserva el contraste.

Theo: Esa es la prioridad. Si un formato breve no admite el matiz, no debemos resolverlo volviendo a una psicología inventada. Revisemos también los pies de foto y el texto de redes para que ninguna versión reduzca el perfil a «reservada» sin explicar en qué ámbito.`,
      },
      {
        title: 'La precisión de no adivinar',
        genre: 'columna de la defensora del lector',
        purpose: 'explicar al público por qué un perfil corrigió una caracterización psicológica',
        text: `Una lectora preguntó por qué la edición digital del perfil de la ministra cambió «tímida» por «reservada en asuntos personales, pero directa sobre políticas». La modificación no fue cosmética. Cada opción atribuía algo distinto y solo una correspondía a las pruebas reunidas.

La entrevista muestra a una dirigente que responde con cuidado, proporciona pocos detalles de su vida y hace una pausa antes de discrepar. También la muestra defendiendo sus posiciones con seguridad ante periodistas y en actos públicos. «Tímida» habría convertido el silencio selectivo en inseguridad social, a pesar de que su conducta pública contradice esa interpretación.

La mesa de estilo consideró otros términos. «Cautelosa» podía sugerir autoprotección: una expectativa de amenaza o una estrategia para ocultar información. Tal motivo no estaba demostrado. «Reticente» describe mejor la renuencia a hablar sobre un asunto concreto. De hecho, el texto conserva esa palabra cuando relata que la ministra se negó a comentar una investigación pendiente. Sin embargo, no era una descripción justa de su participación en temas de política, donde respondió de forma extensa.

«Reservada» ofrece una afirmación más limitada: señala una preferencia por mantener la privacidad. La frase completa evita que esa cualidad invada todo el retrato. La ministra puede ser reservada en lo personal y directa en lo público; ambos rasgos aparecen en el mismo encuentro.

Una colega la definió como «serena y segura de sí misma». Esa expresión aporta calidez y admiración, por lo que se mantuvo como cita atribuida. En un perfil de tono más cercano, el medio podría adoptar una voz semejante. En una nota informativa, la redacción buscaba una palabra sobria y ligada a observaciones concretas.

La diferencia parece pequeña hasta que se considera el poder de una etiqueta. Los lectores rara vez tienen acceso a toda la conversación. Un adjetivo puede transformarse en explicación causal: si alguien es «cauteloso», quizá oculte algo; si es «tímido», quizá no pueda liderar. El periodismo no debe llenar con imaginación el espacio que una fuente decide conservar como privado.

La corrección quedó registrada para evitar que futuras versiones recuperen la primera palabra por error. También recuerda una regla útil: cuando varias palabras cercanas compiten, la mejor no es la más intensa ni la más literaria. Es la que describe el patrón observable, reconoce sus límites y deja fuera los motivos que nadie ha demostrado.

La revisión se extendió al titular y a los pies de foto. Allí el riesgo era mayor, porque una palabra aislada podía circular sin los ejemplos del cuerpo. La redacción eligió «Privada sobre su vida, directa ante el consejo» y descartó «La ministra reservada». La solución ocupa más espacio, pero informa en vez de diagnosticar.

Nada impide que un perfil tenga voz o belleza. Sí debe impedirse que esa voz convierta una asociación cultural en una certeza sobre el carácter. La precisión también es una forma de estilo.`,
      },
    ],
  },
  'c2-rhetoric': {
    en: [
      {
        title: 'Name the Wait',
        genre: 'public policy keynote',
        purpose: 'persuade residents to support transparent reporting without overstating its effect',
        text: `Good evening.

For six months, our permit office recorded every application as it moved through three stages: intake, technical review, and final decision. The log does not tell a flattering story. It does, however, tell a useful one. Most unresolved cases are not scattered evenly across the process. They are concentrated in technical review.

The internal phrase is that “stage-two latency dominates variance.” It is accurate, and almost no one waiting for a permit should be expected to live inside it. Here is what it means: we wait at intake, we wait at review, and too often we wait without an answer.

Tonight I am proposing a public dashboard that shows those stages. Residents will see when an application entered each one, how long it has remained there, and which office owns the next action. Managers will see the same record. Elected officials will no longer receive a single average that hides where delay accumulates.

Transparency is not magic. Publishing a bottleneck does not remove it. A dashboard cannot hire an inspector, resolve a legal dispute, or turn a difficult review into an easy one. Anyone who promises that a chart will end the backlog is selling certainty the evidence does not provide.

What transparency can create is accountability. Accountability is the obligation to explain a result, take responsibility for the next action, and report whether that action worked. It is not blame. Blame looks backward for a person to punish; accountability looks clearly at the record and asks who must act now.

Some delays will have good reasons. A safety review should not be rushed merely because a clock is visible. But a valid reason can be named. An applicant can be told what information is missing. A supervisor can distinguish a complex case from a file that has simply been waiting untouched.

Our promise is therefore bounded and measurable. We will publish the stages. We will name the owner. We will report what changes.

Within ninety days of launch, the council will receive a baseline for each stage. After another ninety days, it will receive a public update on staffing, process changes, and unresolved constraints. If the dashboard reveals that our proposed remedy did not reduce the queue, we will say so and change course.

The purpose is not to decorate government with data. It is to make waiting visible enough that silence can no longer pass for a process. Residents deserve more than a reference number and an indefinite pause. They deserve to know where a decision stands, who is responsible for moving it, and what their government is doing about the delay.

That standard will apply to this proposal too. The dashboard’s code, definitions, and monthly performance summaries will remain public. If a stage is renamed or a case is excluded from the count, the change will be dated and explained. Visibility cannot be credible if the measure itself moves whenever the result becomes uncomfortable.`,
      },
      {
        title: 'Cadence, Evidence, Restraint',
        genre: 'speech coach’s rehearsal brief',
        purpose: 'align a technical argument with credible public delivery',
        text: `Objective

Amara’s keynote must make the permit dashboard intelligible and urgent while preserving the limits of the evidence. The six-month internal log supports one central claim: the technical-review stage accounts for most unresolved cases. It does not prove why those cases accumulate, and it does not show that publication alone will resolve them.

Opening

Begin with the three stages and the ordinary experience of waiting. The original line—“stage-two latency dominates variance”—belongs in the supporting notes, not the opening. It is technically sound but emotionally inert and inaccessible outside the analyst team.

Approved public line: “We wait at intake, we wait at review, and too often we wait without an answer.”

The three-part cadence does more than add rhythm. The first two clauses map the formal stages; the third names the human cost of uncertainty. Deliver the first two at an even pace, then leave a brief space before “without an answer.” Do not increase volume. Restraint will make the absence more credible than outrage would.

Framing

Keep the distinction between accountability and blame. Several early drafts promised to “identify who caused the backlog.” That framing is backward-looking and invites a search for a villain before the causes have been established. Accountability should be defined as an obligation to explain, act, and report. This definition supports the dashboard’s actual function.

Claim discipline

Amara’s stance is reformist but restrained: transparency will expose the bottleneck, not automatically remove it. Avoid “The dashboard will fix the delays.” Use “The dashboard will expose the bottleneck and make the next action visible.” Transparency may change behavior and guide resources, but it cannot automatically remove capacity constraints. The reformist case becomes stronger, not weaker, when its promise is bounded.

Close

The final sequence should pair each public commitment with a verb:

“Publish the stages. Name the owner. Report what changes.”

Hold the parallelism. Do not add a fourth promise about ending the backlog. The evidence cannot sustain it, and the extra clause weakens the cadence.

Delivery

On the six-month log, slow down and cite the period clearly. On “most unresolved cases,” stress most, not all. On the limits of transparency, lower the pace rather than sounding apologetic. Acknowledging a limit is part of the argument: it signals that the speaker knows the difference between a tool and an outcome.

The speech succeeds if listeners leave with three things: a clear picture of the permit stages, a defensible reason for making delay public, and a realistic standard by which they can judge the reform. Public impact should come from structure and precision, not from a promise larger than the record.

Question period

Prepare for the objection that public timing will encourage staff to rush. The answer is not a denial. A visible clock can create bad incentives if quality is omitted, so the dashboard will pair elapsed time with reasons for legitimate holds and an error measure. This reinforces the argument’s central ethic: disclose enough of the system to improve responsibility, not merely enough to produce an attractive ranking.`,
      },
    ],
    es: [
      {
        title: 'La espera también debe rendir cuentas',
        genre: 'artículo de opinión de una responsable pública',
        purpose: 'defender un panel de permisos con una promesa limitada y verificable',
        text: `Una persona que solicita un permiso recibe un número de expediente, pero rara vez una explicación del tiempo. Sabe que entregó la documentación y que algún día llegará una respuesta. Entre esos dos momentos, el proceso parece una sola sala cerrada.

Durante seis meses registramos el paso de cada solicitud por tres fases: recepción, revisión técnica y decisión final. El análisis interno mostró que una fase concentra la mayoría de los casos pendientes. En lenguaje técnico, «la latencia de la fase dos domina la variación». En lenguaje ciudadano: esperamos en la recepción, esperamos durante la revisión y demasiadas veces esperamos sin respuesta.

Proponemos un panel público que muestre cuándo entra cada expediente en una fase, cuánto tiempo permanece allí y qué unidad tiene la siguiente acción. La misma información estará disponible para solicitantes, responsables y representantes públicos. Un promedio general ya no podrá ocultar un atasco concreto.

Conviene decir también lo que el panel no hará. La transparencia mostrará el cuello de botella, pero no lo eliminará por sí sola. No contratará personal, no resolverá una duda jurídica ni convertirá una revisión compleja en una tarea simple. Sería irresponsable presentar una herramienta de información como solución automática.

Su valor está en la rendición de cuentas. Rendir cuentas significa explicar una situación, asumir la obligación de actuar e informar de los resultados. No equivale a repartir culpa. La culpa suele mirar hacia atrás para encontrar a quién atribuir un fallo; la rendición de cuentas mira el registro y establece quién debe mover el caso ahora.

Habrá demoras justificadas. Una comprobación de seguridad no debe acelerarse solo porque el reloj sea visible. Sin embargo, una razón válida puede comunicarse, y una solicitud incompleta puede indicar qué falta. También podremos distinguir un expediente difícil de otro que simplemente permanece detenido.

La promesa será acotada: publicar las fases, nombrar a la persona responsable e informar de los cambios. A los noventa días presentaremos la duración inicial de cada etapa. Noventa días después explicaremos qué ajustes se hicieron y si funcionaron. Si una medida no reduce la espera, lo reconoceremos.

No buscamos decorar la administración con gráficos. Queremos impedir que el silencio se confunda con un procedimiento. Un panel no garantiza rapidez, pero permite exigir explicaciones concretas y decisiones visibles. Esa es una reforma modesta frente al tamaño del problema, y precisamente por eso puede juzgarse con honestidad.

También publicaremos cómo se construye la medida. Si una fase cambia de nombre, si se excluye un tipo de expediente o si se modifica el punto de inicio del reloj, la decisión quedará fechada y explicada. No habría rendición de cuentas si la propia regla pudiera moverse cuando un resultado incomoda.

La calidad aparecerá junto al tiempo. Una revisión segura puede requerir una espera legítima, y el panel debe distinguirla de la inactividad. Hacer visible una demora no autoriza a resolverla ocultando errores. La responsabilidad pública exige mirar ambas consecuencias.`,
      },
      {
        title: 'Ensayo de un discurso que no promete milagros',
        genre: 'crónica política entre bastidores',
        purpose: 'mostrar cómo la forma retórica puede aumentar impacto sin deformar la evidencia',
        text: `Amara detuvo el ensayo en la tercera diapositiva. La frase proyectada decía: «La latencia de la fase dos domina la variación». El equipo de análisis la consideraba impecable. El asesor de discursos, sentado al fondo, preguntó cuántas personas fuera de la oficina podrían repetirla al salir.

La evidencia no estaba en discusión. Un registro interno de seis meses mostraba que la fase de revisión concentraba la mayoría de los permisos aún pendientes. El problema era convertir ese hallazgo en una imagen pública sin exagerarlo. La primera versión del discurso acumulaba porcentajes y términos técnicos, pero su cadencia resultaba plana.

Amara probó una reformulación: «Esperamos en la recepción, esperamos durante la revisión y demasiadas veces esperamos sin respuesta». La repetición organizaba las tres fases y la última parte desplazaba la atención hacia la experiencia humana. El asesor le pidió que no elevara la voz. Una pausa breve antes de «sin respuesta» comunicaba más que una indignación ensayada.

Otro debate surgió alrededor de dos palabras. Un borrador hablaba de «encontrar a los culpables del atraso». Amara lo sustituyó por «establecer responsabilidades». Explicó que la rendición de cuentas obliga a informar y actuar, mientras la culpa se limita a una atribución retrospectiva. El panel debía señalar quién tenía la siguiente tarea, no anticipar un juicio sobre por qué se había producido cada demora.

El equipo también recortó una promesa. «La transparencia eliminará el cuello de botella» se convirtió en «la transparencia mostrará el cuello de botella». Nadie podía afirmar que publicar los tiempos resolvería automáticamente la falta de capacidad o los casos complejos. La contención protegía la credibilidad: una propuesta reformista no necesitaba fingir que una herramienta era un resultado.

Para el cierre, ensayaron una secuencia paralela: «Publicaremos las fases, nombraremos al responsable e informaremos de los cambios». Cada verbo correspondía a una acción comprobable. La tentación de añadir «acabaremos con la espera» desapareció después de una mirada al registro.

Al final de la tarde, el discurso era más breve y tenía mayor fuerza. No porque escondiera las limitaciones, sino porque las incorporaba. La evidencia ofrecía una dirección; el ritmo permitía recordarla; la promesa acotada daba al público una medida para evaluar su cumplimiento. Amara guardó las diapositivas técnicas para las preguntas. En el atril llevaría una idea más sencilla: hacer visible la espera no la resuelve, pero impide que nadie pueda ignorarla.

Antes de marcharse, ensayaron una pregunta hostil: «¿El panel presionará al personal para aprobar expedientes inseguros?». Amara no la descartó. Respondió que el tiempo se publicaría junto a las razones de las pausas y a un indicador de errores. Un reloj aislado podía crear incentivos dañinos. Esa respuesta reforzaba, una vez más, el centro retórico del discurso: transparencia no como espectáculo, sino como obligación de explicar decisiones completas.`,
      },
    ],
  },
  'c2-specialized-domains': {
    en: [
      {
        title: 'Advisory Finding on the Sentinel Alert Pilot',
        genre: 'medical-technology advisory report',
        purpose: 'define disputed technical terms and recommend whether to expand a pilot',
        text: `Executive finding

The panel does not recommend expanding the Sentinel device-alert system at this time. The pilot produced useful signals, but inconsistent definitions and the small sample prevent a reliable comparison with the existing review process. A larger fictional trial should report both flagged and unflagged cases under an agreed protocol.

Pilot result

Sentinel evaluated 200 routine device checks and flagged 18 for specialist review. This figure has been described in meetings as evidence of either excessive caution or strong detection. Neither interpretation can be assessed from the count alone.

Definition problem

Two specialists use “false alarm” differently: one means any non-critical alert, while the other means an alert unsupported after review. Under the first definition, an alert about a minor but real maintenance issue counts as false. Their reported rates therefore measure different outcomes.

Before the panel can compare versions of the system, it must adopt one operational definition and apply it to the same cases. The recommended definition is: a flagged alert unsupported by the evidence available after specialist review. Non-critical but substantiated findings should be reported separately.

Performance language

Sentinel may be sensitive, meaning that its decision threshold is set to flag borderline cases. Sensitivity is not the same as overall accuracy. A system can identify many true problems while also flagging many routine cases, or it can appear reassuring while missing conditions among the unflagged group. Accuracy requires information about correct outcomes across both categories.

Audience communication

For specialists, the report will retain “decision threshold.” In the public summary, the first use should be followed by a plain explanation: the point at which the system asks a human to look. This wording preserves the mechanism without implying that the system itself makes the clinical decision.

Required next study

The expanded trial should include enough checks to estimate outcomes with narrower uncertainty. Every alert must receive a documented specialist decision. A blinded sample of unflagged checks must also be reviewed to identify missed cases. Minor, critical, unsupported, and indeterminate findings should be separate categories.

Recommendation

Define the terms before collecting the next dataset, publish the category counts rather than a single “false-alarm rate,” and postpone rollout beyond the pilot sites. The current evidence supports continued evaluation, not adoption. This is not a finding that Sentinel fails; it is a finding that the panel cannot yet say, with a shared meaning, how well it performs.

Governance

The next protocol must be approved before engineers tune the threshold. Any later change will be versioned and evaluated on a separate dataset, preventing performance claims from being optimized against the same cases used to choose the setting. Patient and maintenance representatives will review the public definitions. Their role is not to replace specialist judgment, but to identify language that appears clear inside the panel and changes meaning outside it.`,
      },
      {
        title: 'What Does an Alert Actually Mean?',
        genre: 'public question-and-answer explainer',
        purpose: 'help non-specialists understand a cautious decision about a device-alert system',
        text: `What was tested?

A fictional system called Sentinel reviewed information from 200 routine device checks. It marked 18 cases for a specialist to examine. The system did not diagnose a fault. It indicated that the information had crossed a decision threshold—the point at which the system asks a human to look.

Were the 18 alerts wrong?

That question cannot be answered with a single number because the review team discovered that specialists were using “false alarm” in two different ways. One specialist called every non-critical alert false, even when the review found a genuine minor maintenance issue. Another used the term only when no evidence supported the alert after review. Both uses can appear in ordinary professional conversation, but they cannot be mixed in one performance measure.

Is a system that flags more cases better?

Not necessarily. A low threshold may make a system sensitive to borderline cases. That can help it notice problems that a stricter system might miss. It can also send more routine cases to specialists. Sensitivity describes one aspect of performance; it is not the same as being accurate across all checks.

Why do unflagged cases matter?

If researchers examine only alerts, they can count unsupported alerts but cannot know how many problems the system failed to mark. Accuracy must include both flagged and unflagged cases. The next trial will therefore ask specialists to review every alert and a carefully selected sample of checks that received no alert.

Did the panel reject Sentinel?

No. It postponed a wider rollout. The pilot involved only 200 checks, and the key categories were not defined consistently before the data were collected. Expanding now would make staff depend on a performance estimate that the panel cannot interpret confidently.

What happens next?

The specialists will agree on operational definitions before a larger fictional trial begins. Reports will separate critical findings, genuine minor findings, unsupported alerts, indeterminate cases, and missed cases. They will also state how uncertain each estimate is.

Why not simplify the message and just publish an “accuracy score”?

A single score would be easy to repeat and hard to use responsibly. Different errors have different consequences, and an impressive average can hide a serious weakness. The panel’s task is to make the eventual decision intelligible without removing the distinctions that make it safe.

The current conclusion is deliberately limited: Sentinel may justify further study, but the pilot does not yet justify expansion. Clear definitions are not an administrative delay. They are part of knowing what the evidence means.

Who will oversee the next trial?

Specialists will classify the findings, but they will not work alone. Device technicians will document maintenance conditions, statisticians will predefine the comparisons, and patient representatives will review the public explanations. Any change to the threshold will be dated and tested on new cases rather than quietly applied to the same records.

When will expansion be reconsidered?

Only after the larger trial reports all categories, uncertainty around the estimates, and the effect on specialist workload. A favorable result must be understandable not only as a score, but as a balance of problems found, unnecessary reviews created, and problems missed.`,
      },
    ],
    es: [
      {
        title: 'Acta técnica sobre el sistema de alertas',
        genre: 'acta de un panel asesor',
        purpose: 'registrar definiciones operativas y condiciones para continuar un ensayo',
        text: `Punto tratado

El panel examinó los resultados preliminares de un sistema ficticio que genera alertas durante revisiones rutinarias de dispositivos. De 200 comprobaciones, el sistema marcó 18 para evaluación especializada.

Discrepancia detectada

Dos especialistas presentaron tasas distintas de «falsas alarmas», pero la diferencia no procedía únicamente de sus resultados. Cada uno utilizaba otra definición. El primero consideraba falsa cualquier alerta que no correspondiera a un fallo crítico, incluidos problemas menores confirmados. El segundo reservaba el término para alertas que, después de la revisión, no contaban con evidencia suficiente.

Ravi señaló que no es posible comparar el rendimiento hasta adoptar una definición operativa común. El panel acordó denominar «alerta no respaldada» a todo caso marcado que no se sostenga tras la evaluación especializada. Los hallazgos reales pero no críticos formarán una categoría separada.

Conceptos de rendimiento

Se discutió la afirmación de que el sistema era «muy preciso» porque detectaba casos dudosos. Ravi distinguió sensibilidad y precisión general. Un sistema sensible utiliza un umbral que puede marcar situaciones fronterizas. Eso puede reducir algunos casos no detectados, pero también aumentar las revisiones innecesarias. Para hablar de precisión hay que considerar aciertos y errores tanto entre los casos marcados como entre los no marcados.

Comunicación a distintos públicos

En el informe técnico se mantendrá «umbral de decisión». En materiales para personas no especialistas, la primera aparición incluirá una aclaración: «el punto en que el sistema pide que una persona revise». Esta explicación evita sugerir que la herramienta toma por sí misma una decisión clínica.

Siguiente ensayo

El panel exige una muestra ficticia de mayor tamaño. Todas las alertas recibirán evaluación documentada y una parte de los casos no marcados se revisará de forma independiente para detectar omisiones. El protocolo definirá antes de comenzar las categorías crítica, menor, no respaldada, indeterminada y no detectada.

Resolución

Se aplaza la expansión del sistema fuera de los centros piloto. El aplazamiento no equivale a una conclusión de fracaso. Significa que los datos actuales no permiten describir el rendimiento con términos compartidos ni estimar adecuadamente los casos omitidos.

Antes de reconsiderar el despliegue, el equipo deberá definir los términos, aplicar el mismo criterio a todos los expedientes e informar de resultados completos. La claridad técnica no puede añadirse al final como una traducción; debe formar parte del diseño del estudio.

Gobernanza

El protocolo será aprobado antes de ajustar el umbral. Si el equipo modifica después ese punto, registrará la versión y la evaluará con datos distintos. Así se evita elegir una configuración por su buen resultado en los mismos casos usados para diseñarla.

Participarán también representantes de pacientes y de mantenimiento. No sustituirán el juicio especializado, pero revisarán si las definiciones públicas conservan su significado fuera del panel. El informe incluirá la carga adicional de trabajo, porque una herramienta que deriva demasiados casos puede desplazar otros cuidados aunque detecte señales reales.

La próxima decisión deberá relacionar beneficio, omisiones, revisiones innecesarias e incertidumbre. Ninguna de esas dimensiones se esconderá dentro de una única puntuación.`,
      },
      {
        title: 'Dieciocho alertas no son dieciocho diagnósticos',
        genre: 'folleto informativo para un consejo de pacientes',
        purpose: 'explicar riesgos, incertidumbre y supervisión humana sin perder precisión',
        text: `Un nuevo sistema ficticio examinó 200 revisiones rutinarias de dispositivos y señaló 18 para que las viera una persona especialista. Ese resultado ha generado una pregunta comprensible: ¿encontró dieciocho fallos?

No necesariamente. Una alerta indica que la información cruzó un umbral de decisión. Dicho de forma sencilla, llegó al punto en que el sistema pide que una persona revise. La herramienta no determina por sí sola si existe un problema ni cuál es su gravedad.

Al analizar el piloto, el panel descubrió que «falsa alarma» significaba cosas diferentes para dos especialistas. Uno llamaba falsa a cualquier alerta que no fuera crítica, aunque revelara una necesidad menor de mantenimiento. Otro solo aplicaba la expresión cuando la revisión no encontraba evidencia que apoyara la alerta. Por eso dos porcentajes con la misma etiqueta podían contar realidades distintas.

El siguiente estudio utilizará categorías comunes. Distinguirá problemas críticos, hallazgos menores reales, alertas sin respaldo y casos que sigan siendo dudosos. Esa separación permite entender qué carga adicional reciben los equipos y qué beneficio obtiene cada revisión.

También se examinarán casos no marcados. Si solo se estudian las 18 alertas, se puede saber cuántas resultaron poco útiles, pero no cuántos problemas pasaron inadvertidos. Un sistema puede ser sensible y señalar situaciones fronterizas sin ser preciso en el conjunto de los casos. Para valorar su funcionamiento hay que mirar los aciertos y los errores a ambos lados.

¿Por qué no se amplía ya? La muestra es pequeña, las definiciones iniciales no eran uniformes y todavía falta estimar los casos no detectados. El panel decidió aplazar el despliegue hasta contar con un ensayo ficticio mayor. Todas las alertas tendrán revisión especializada y también se comprobará una muestra de resultados sin alerta.

La decisión no afirma que el sistema sea inútil. Afirma que aún no sabemos lo suficiente para depender de él a mayor escala. Mantener la supervisión humana y definir cada término protege tanto a pacientes como a profesionales. Una cifra simple puede transmitir seguridad, pero una decisión segura necesita explicar qué se contó, qué pudo faltar y quién conserva la responsabilidad final.

El consejo de pacientes pidió además que el próximo informe muestre consecuencias concretas. No basta con publicar cuántas alertas fueron correctas: debe indicarse cuántas revisiones adicionales generó el sistema, cuánto tardaron y si desplazaron otras tareas. Una alerta útil puede perder valor si llega cuando no existe capacidad para responder.

Los ajustes del umbral quedarán fechados. No se permitirá cambiarlo y evaluar después el resultado con los mismos expedientes, porque eso produciría una impresión artificial de rendimiento. Cada versión se comprobará con casos nuevos.

Especialistas, técnicos, estadísticos y representantes del público revisarán juntos las definiciones. Sus responsabilidades serán distintas, pero compartirán un objetivo: que «sensible», «preciso» y «falsa alarma» signifiquen lo mismo en la tabla técnica, en la decisión del panel y en la explicación que recibe una persona afectada.

La expansión solo volverá a la agenda cuando el estudio permita contestar cuatro preguntas: qué problemas encontró, qué alertas no tenían respaldo, qué casos omitió y qué coste operativo produjo.`,
      },
    ],
  },
  'c2-dialect-variation': {
    en: [
      {
        title: 'Three Ways to Address a Room',
        genre: 'radio documentary transcript',
        purpose: 'represent regional speech while examining how prestige judgments enter conversation',
        text: `NARRATOR: At a community kitchen in the north, coordinator Maya Singh stands beside a row of steel tables.

MAYA: If you all can bring the trays over here, we’ll start serving at twelve.

NARRATOR: Two hundred miles east, another volunteer gives the same instruction.

JON: You lot take the hot dishes. I’ll carry the bread.

NARRATOR: And in the capital, organizer Lena Ortiz uses no special plural form.

LENA: Can you put the drinks near the door?

INÉS: Three speakers, three ordinary ways of addressing more than one person. “You all,” “you lot,” and “you” point to the same kind of audience. In each recording, the volunteers understand and act. Nobody asks who is being addressed.

GUEST: I understand “you lot,” but I still think it sounds incorrect on national radio.

INÉS: What makes it incorrect?

GUEST: It isn’t standard. Presenters are usually taught to say “you.”

INÉS: That describes its relation to a selected broadcasting norm. “Nonstandard” can be precise in that context. “Wrong” is a broader judgment. It suggests that the form fails as language, even though the exchange we just heard succeeded without repair.

GUEST: National programs need consistency.

INÉS: Shared scripts sometimes do. An emergency announcement, for example, benefits from wording that has been tested across regions. But a documentary is also a record of personal speech. If we erase every regional variant, we imply that only one group sounds credible enough to represent itself.

MAYA: I change some expressions when visitors look puzzled. That’s just part of talking to people. But “you all” has never stopped anyone picking up a tray.

JON: I might not use “you lot” in a formal statement. Here, it’s how I speak to the volunteers every week.

LENA: I hear both forms and know exactly what they mean. Sometimes I borrow “you all” because it makes the plural clearer.

INÉS: Intelligibility is not the same as prestige. A form may be widely understood and still be treated as lower status because of who uses it. The value judgment can create the first real obstacle: after a guest labels a familiar expression incorrect, speakers begin defending their legitimacy instead of completing the task.

NARRATOR: In the final edit, all three variants remain. Brief context identifies the regions, but no sound effect or correction marks one as defective. The standardized narration connects the scenes; the participants retain their own voices.

INÉS: Accommodation should be mutual. Speakers can adapt when a listener genuinely needs help, and listeners can resist treating unfamiliarity as failure. The successful exchanges in these kitchens offer the strongest evidence: different forms carried the same work, and the trays arrived at the tables.

NARRATOR: After the recording, the three coordinators listen to one another’s clips. Each recognizes the task before hearing the explanation. Their laughter comes from familiarity, not correction.`,
      },
      {
        title: 'Editorial Standard: Variation Without Hierarchy',
        genre: 'national broadcaster’s language policy',
        purpose: 'guide editors in balancing shared scripts, intelligibility, and respect for personal speech',
        text: `Scope

This standard applies to documentaries, interviews, narration, captions, and prepared public-information scripts. It distinguishes consistency required for a shared product from uniformity imposed on an individual speaker.

Core principle

Regional and social variants should be assessed for intelligibility, accuracy in context, and relevance—not for their proximity to a prestigious accent or grammar. Editors must not convert “nonstandard,” meaning outside a selected institutional norm, into “wrong,” a stigmatizing claim about a speaker’s language.

Illustrative case

In one documentary, participants addressed plural groups with “you all,” “you lot,” and “you.” All three turns are intelligible in context, but one guest labels one form “incorrect.” Inés’s evidence is the successful exchange itself: no listener asks for repair until the value judgment begins. The later value judgment is not evidence of communicative failure.

Prepared narration

The broadcaster may standardize a narrator’s script when consistent wording improves navigation, accessibility, or legal reliability. Emergency messages and national instructions must use forms tested with audiences across regions. This choice establishes a common production convention. It does not establish a hierarchy among the personal varieties heard elsewhere in the program.

Interview and documentary speech

Do not rewrite a participant’s regional grammar merely to make it resemble the narrator’s. Captions should preserve meaning and voice, correcting only demonstrable transcription errors. If a term is unlikely to be understood beyond its region, provide unobtrusive context, a brief gloss, or a follow-up question. Do not add comic sound, corrective punctuation, or a visual cue that frames the variant as deficient.

Accommodation

Speakers often adjust naturally to listeners, and editors may request clarification where comprehension genuinely fails. Accommodation must not become a one-way demand that less prestigious speakers continually abandon their forms while audiences make no effort to interpret them. Familiarity can be increased through context.

Disagreement

If a contributor labels a variant “bad,” “lazy,” or “incorrect,” the claim may remain when it is editorially relevant, but it must not pass as uncontested fact. Ask what standard is being invoked and whether communication failed. Include informed context about variation and avoid creating a false debate over a settled linguistic observation.

Decision record

For the documentary case, the final cut retains all three plural forms, identifies the settings, and removes an unsupported ranking among the speakers. The edit preserves a standard connecting script while respecting personal speech.

Accountability

Complaints about intelligibility should be reviewed using the actual passage and audience evidence. Complaints based solely on prestige require a different response: recognition that discomfort with a form does not establish that the form is unclear, incoherent, or unfit for national life.

Archive and reuse

When clips are republished, the contextual framing must travel with them. A regional form isolated in a promotional montage can be made to seem comic even if the original program treated it neutrally. Metadata should identify the speaker, setting, and date without assigning a hierarchy. Search tags may include both the local expression and a broadly familiar equivalent so audiences can find the material without replacing the wording itself.`,
      },
    ],
    es: [
      {
        title: 'Las voces que caben en una radio nacional',
        genre: 'reportaje sonoro',
        purpose: 'documentar variación regional y cuestionar una jerarquía sin fundamento',
        text: `NARRADORA: Inés coloca tres grabaciones sobre la mesa de edición. En la primera, una coordinadora se dirige a un grupo de voluntarios.

VOZ 1: ¿Cómo están? Pongan las cajas junto a la entrada, por favor.

NARRADORA: En la segunda, un cocinero de otra región saluda al mismo número de personas.

VOZ 2: ¿Cómo estáis? Cuando terminéis, dejad las bandejas aquí.

NARRADORA: La tercera voz elige otra fórmula.

VOZ 3: ¿Qué tal están? Si pueden acercarse, empezamos.

INÉS: Las tres personas hablan a grupos equivalentes. Sus tratamientos plurales varían, pero las instrucciones se cumplen. Nadie pide aclaración.

INVITADO: Se entienden, sí, aunque «vosotros» no debería aparecer en una emisión para todo el país. En muchos lugares suena ajeno.

INÉS: Que una forma sea regional o no coincida con el guion estándar no la vuelve incorrecta. «No estándar» expresa una relación con la norma que una institución ha seleccionado. «Incorrecta» convierte esa elección en un juicio más amplio sobre la voz de otra persona.

INVITADO: La radio necesita una manera común de hablar.

INÉS: La narración puede seguir un guion estandarizado para conectar escenas. Un aviso nacional también necesita palabras probadas entre públicos distintos. Pero el habla personal cumple otra función: muestra quién participa y cómo se relaciona con su comunidad. Sustituir cada variante borraría precisamente aquello que el documental quiere representar.

VOZ 1: Si alguien no entiende una palabra, la cambio o la explico. También espero que me pregunten antes de decidir que hablo mal.

VOZ 2: Yo adapto el registro en una reunión formal, pero con este equipo hablo como cada semana. Todos saben qué deben hacer.

INÉS: La propia conversación ofrece una prueba. La comunicación solo se detuvo cuando apareció el juicio de valor. Antes, las tres formas habían producido un intercambio satisfactorio.

NARRADORA: La edición final conserva «¿Cómo están?», «¿Cómo estáis?» y «¿Qué tal están?». Una referencia breve sitúa cada escena. No se añade corrección, risa ni señal de inferioridad. La voz narradora mantiene una convención común y quienes participan conservan la suya.

INÉS: La adaptación al interlocutor debe ser respetuosa y mutua. Quien habla puede reformular ante una dificultad real; quien escucha puede usar el contexto y preguntar. La inteligibilidad no depende de que todo el país comparta una única forma prestigiosa. A veces depende de abandonar la idea de que lo familiar es correcto por naturaleza y lo ajeno necesita permiso.

NARRADORA: Después de grabar, las tres personas escuchan las voces de las otras regiones. Reconocen la tarea antes de recibir una explicación. Comentan diferencias de ritmo y de trato, pero ninguna confunde la variante con una orden distinta.

INÉS: También cuidaremos cómo circulan estos fragmentos fuera del documental. Un montaje promocional puede convertir una voz en caricatura si la separa de la escena. Cada extracto conservará el contexto, el nombre de quien habla y la misma mezcla sonora que las demás voces.

NARRADORA: La radio no elimina la distancia entre variedades. La hace audible y ofrece suficientes elementos para atravesarla. En una cocina, la prueba final sigue siendo concreta: todos entendieron a quién se hablaba y qué bandeja debía moverse.`,
      },
      {
        title: 'Respuesta de la defensora de la audiencia',
        genre: 'resolución ante una queja de oyentes',
        purpose: 'explicar por qué una variante regional se mantuvo en un documental',
        text: `Queja recibida

Varios mensajes cuestionaron la presencia de «¿Cómo estáis?» en un documental nacional. Una persona afirmó que la forma era incorrecta; otras señalaron que no se usa en sus regiones y pidieron sustituirla por «¿Cómo están?».

Análisis

El fragmento muestra a tres hablantes que se dirigen a grupos mediante «¿Cómo están?», «¿Cómo estáis?» y «¿Qué tal están?». Los tres turnos se entienden por el contexto, pero una persona califica una forma de «incorrecta». La propia interacción respalda su argumento: el intercambio funciona y nadie pide aclaración hasta que aparece el juicio de valor. La valoración posterior no demuestra ningún fallo comunicativo.

«¿Cómo estáis?» es una variante regional del tratamiento plural. Su distancia respecto de una norma seleccionada para ciertos guiones puede describirse como no estándar dentro de esa producción concreta. Esa etiqueta no significa que la forma sea lingüísticamente defectuosa. Llamarla «incorrecta» amplía un criterio institucional hasta convertirlo en una jerarquía entre hablantes.

Criterio editorial

La emisora utiliza un guion común en la narración y en mensajes que requieren máxima uniformidad, como instrucciones de emergencia. Esa estandarización cumple una función práctica. No obliga a transformar el habla espontánea de quienes aparecen en un reportaje.

Corregir la voz participante habría reducido la fidelidad documental y habría comunicado que solo una variedad merece presencia pública. La edición optó por conservar las tres formas y añadir contexto geográfico cuando resultaba útil. También eliminó una formulación del invitado que presentaba el prestigio como si fuera una medida objetiva de claridad.

Inteligibilidad y adaptación

La audiencia nacional no comparte todos los regionalismos. Cuando una expresión impida comprender un hecho importante, la emisora puede incluir una aclaración o pedir una reformulación. En este caso, la acción posterior y las respuestas confirman la inteligibilidad mutua.

La adaptación tampoco debe exigirse siempre a la voz menos prestigiosa. Escuchar una variedad desconocida forma parte de una conversación nacional. El público puede apoyarse en la escena, aceptar una pequeña diferencia y preguntar cuando sea necesario.

Resolución

No se modificará el documental. La variante se mantendrá porque es comprensible, auténtica y relevante para la representación de las personas grabadas. La emisora revisará cualquier problema real de acceso, pero no tratará la mera falta de familiaridad como prueba de error.

Una norma compartida puede organizar un guion. No debe utilizarse para negar legitimidad a todas las voces que se apartan de ella.

Recomendaciones adicionales

Los archivos y avances promocionales mantendrán el mismo criterio. No se aislará una pronunciación o una forma gramatical para producir un efecto cómico que no existe en la obra completa. Las fichas podrán incluir la variante local y una equivalencia extendida como términos de búsqueda, pero esa ayuda no sustituirá las palabras pronunciadas.

La emisora formará a quienes subtitulan para distinguir un error de transcripción de una diferencia regional. También pedirá datos cuando una queja afirme que algo no se entiende: minuto exacto, expresión y acción interpretada. Esa información permite resolver barreras reales.

La resolución reconoce que una persona puede preferir otra forma en contextos formales. Esa preferencia no autoriza a presentar su prestigio como una propiedad natural. El documental logró una convención compartida sin crear una jerarquía: narración común, voces propias y contexto suficiente.`,
      },
    ],
  },
  'c2-translation-editing': {
    en: [
      {
        title: 'Localization Decision Record: North Exit Instruction',
        genre: 'bilingual editorial decision log',
        purpose: 'document why a public-safety translation prioritizes function over literal equivalence',
        text: `Source

“Leave now through the north exit; do not wait for personal items.”

Rejected literal draft

“Abandon the premises immediately via the northern egress; do not delay for personal effects.”

Context

The message will appear on wall signs and be read aloud during an evacuation. Readers may encounter it under noise, time pressure, or limited visibility. The required actions are sequential: leave now, use a specified exit, and do not stop to collect belongings.

Comprehension evidence

Five test readers reviewed the literal draft. Two paused over “premises” and asked whether it referred to the room, the floor, or the entire building. None paused when the same instruction used “building.” “Northern egress” also required explanation in the spoken version. The wording was formally close to the source’s institutional register but functionally weaker in an emergency.

Lexical choices

“Leave” is plain and immediate. “Evacuate” is accurate in a procedural plan and may be appropriate in a staff command, but it can sound more formal when addressed directly to a mixed public. “Flee” was rejected because it may imply panic and uncontrolled movement. “Belongings” was preferred to “personal effects” because it is shorter and more familiar in speech.

Sequence

The instruction must preserve action order. A draft that began with “Do not collect your belongings” focused attention on the prohibited object before telling readers where to move. The approved version begins with movement and immediately names the route.

Decision

“Leave the building now by the north exit. Do not stop for belongings.”

Rationale

The final wording does not match every source word, but it preserves intent, urgency, and sequence. “Building” resolves the scope that test readers questioned. “By the north exit” is readily understood on a sign and in speech. “Do not stop” makes the interruption risk explicit without inviting panic.

Quality controls

The sign layout will keep each action on its own line. The spoken recording will use a firm, even pace and will not add explanatory material between the two commands. A reverse review confirms that the localized text neither introduces a new route nor weakens the prohibition.

Status

Approved for the pilot site. The decision and test evidence are recorded so future editors do not restore the bureaucratic wording merely because it appears more literally equivalent. In safety communication, fidelity belongs to the intended action, not to the surface order of individual words.

Maintenance note

If the building changes its wayfinding labels, the localized instruction must be retested rather than edited in isolation. “North exit” should match the words and symbols people can see from the corridor. Audio, sign, and staff script must use the same destination. A technically elegant translation that conflicts with the physical label creates a new hazard, so terminology control extends beyond the sentence to the environment in which it acts.`,
      },
      {
        title: 'The Sign That Slowed People Down',
        genre: 'post-drill safety review',
        purpose: 'show how an editorial choice affected action during an evacuation exercise',
        text: `During the first evacuation drill, observers noticed a delay near the north corridor. The alarm was audible and the exit lights were working, yet several participants slowed to read a temporary sign. It said: “Abandon the premises immediately via the northern egress. Do not delay for personal effects.”

The sentence was a close rendering of the source message, “Leave now through the north exit; do not wait for personal items.” On paper, every element seemed present. In use, the translation changed the instruction’s force. “Premises” left some readers uncertain about whether they should leave the room or the whole building. “Egress” was recognized by facilities staff but not by everyone else. The formal vocabulary also sounded unlike the direct spoken command played over the loudspeaker.

After the drill, five participants completed a brief comprehension check. Two paused over “premises” and described different boundaries. No participant paused when shown a version using “building.” Several also remembered the prohibition against collecting property but could not immediately repeat the route.

The review team considered three opening verbs. “Evacuate” was precise in the procedural manual, where trained staff used it routinely. “Flee” created the wrong emotional frame, suggesting panic. “Leave” was the clearest public instruction: short, direct, and compatible with calm movement.

The editors also changed the order and rhythm. The replacement sign read:

LEAVE THE BUILDING NOW
BY THE NORTH EXIT

DO NOT STOP FOR BELONGINGS

In the second drill, participants began moving before finishing the first block because the action and destination appeared together. No one stopped to ask what area “premises” covered. Observers did not claim that wording alone caused every improvement; participants had also seen the route once before. Still, the comprehension results and the disappearance of the same hesitation supported the revision.

Marcus, who led the quality review, recorded the principle behind the decision. Functional urgency and sequence mattered more than matching each source word. The final version preserved all required content while changing tone and syntax for the conditions in which it would be used.

The approved sign will now be tested at two additional sites with different layouts and reader groups. The editorial record stays attached to it. That record is not bureaucratic decoration: it protects a safety choice from being reversed by a later reviewer who sees only that “abandon the premises” looks more formal and therefore assumes it must be more accurate.

The next sites will also test alignment between language and space. If a corridor sign says “North Exit,” the spoken message cannot call the same route “northern doors” without reason. Observers will note whether people look up, reverse direction, or ask staff for confirmation. Editors, facilities managers, and accessibility reviewers will examine the results together. The sentence is only one part of the instruction; typography, sound, route markings, and staff repetition must point toward the same action.`,
      },
    ],
    es: [
      {
        title: 'Comentario de traducción para una señal de emergencia',
        genre: 'informe de una editora bilingüe',
        purpose: 'defender una adaptación basada en urgencia, secuencia y comprensión',
        text: `Texto de partida

«Salga ahora por la salida norte; no pierda tiempo recogiendo sus pertenencias».

Primer borrador

«Abandone las instalaciones inmediatamente por la salida septentrional; no se demore por sus efectos personales».

El primer borrador reproduce elementos léxicos del original, pero no funciona en las condiciones previstas. La señal debe leerse deprisa y también se convertirá en una instrucción oral. «Abandone las instalaciones» tiene un tono burocrático que debilita la inmediatez. «Instalaciones» puede abarcar un local, una planta o un conjunto de edificios, y «septentrional» no es la forma habitual de identificar una puerta durante una urgencia.

Una prueba con cinco lectores confirmó el problema. Dos se detuvieron ante «instalaciones» para preguntar qué espacio debían abandonar. Ninguno se detuvo ante «edificio». La correspondencia palabra por palabra estaba produciendo una pausa precisamente donde el mensaje debía iniciar movimiento.

Se compararon tres verbos. «Salga» es directo y comprensible. «Evacúe» resulta adecuado en un procedimiento formal o en una orden dirigida a personal entrenado, pero introduce un registro más institucional. «Huya» puede sugerir pánico y no describe la salida ordenada que exige el plan.

La secuencia también debe conservarse por función, no solo por posición. Primero se ordena salir; después se nombra la ruta; por último se prohíbe detenerse. Una versión que comienza con las pertenencias puede dirigir la atención hacia los objetos antes de indicar adónde moverse.

Versión aprobada

«Salga ahora del edificio por la salida norte. No se detenga a recoger sus cosas».

«Edificio» resuelve la ambigüedad observada. «Salida norte» coincide con la rotulación física. «No se detenga» expresa el riesgo operativo con mayor claridad que «no pierda tiempo». «Sus cosas» ofrece naturalidad en la grabación oral; en documentación interna puede mantenerse «pertenencias».

La decisión no pretende simplificar todo mensaje público ni descartar el vocabulario técnico. Responde a una audiencia diversa bajo presión. La fidelidad consiste aquí en provocar la misma acción segura con un tono comprensible.

Se documentan las opciones, la prueba y la razón para que otras versiones mantengan la urgencia funcional. Una traducción responsable no demuestra precisión imitando cada palabra. Demuestra precisión cuando conserva propósito, orden y consecuencias.

Coherencia con el entorno

La señal no puede revisarse al margen del edificio. «Salida norte» debe coincidir con las palabras y los símbolos visibles en el pasillo. Si el audio dice «puerta septentrional» mientras el rótulo dice «salida norte», la variación introduce una decisión innecesaria bajo presión. Texto, grabación y personal usarán el mismo destino.

También se comprobará la accesibilidad. La división en líneas debe conservar el orden al ser leída por tecnologías de apoyo, y la grabación no dependerá solo del color de una flecha. Las personas encargadas de las rutas revisarán que el nombre siga siendo correcto tras cualquier reforma.

Control de cambios

Una futura actualización no sustituirá «cosas» por «efectos personales» únicamente para elevar el registro. Cualquier cambio indicará qué problema resuelve y se probará con lectores. Si la audiencia o el canal cambian, podrá existir otra versión; por ejemplo, el manual interno puede usar «evacuar». Esa variante no debe filtrarse automáticamente al mensaje público.

La decisión editorial termina cuando la instrucción funciona como sistema: palabra, voz, señal y recorrido dirigen a la misma acción sin pausa evitable.`,
      },
      {
        title: 'De la pared al altavoz',
        genre: 'informe municipal de implementación',
        purpose: 'coordinar una instrucción localizada entre señalización, audio y simulacros',
        text: `Antecedentes

El municipio revisó una señal ficticia destinada a una salida de emergencia. La primera adaptación decía «abandone las instalaciones», expresión formal que parecía adecuada en el expediente escrito. Durante una prueba, dos lectores se detuvieron para decidir qué significaba «instalaciones». Al presentarles «edificio», ninguno mostró la misma duda.

Objetivo

La instrucción debe funcionar tanto en un cartel como a través de altavoces. En ambos casos, las personas tienen que comprender tres acciones en orden: salir ahora, utilizar la puerta norte y no detenerse a recoger objetos.

Texto definitivo

«Salga ahora del edificio por la salida norte. No se detenga a recoger sus cosas».

Justificación editorial

El equipo descartó la equivalencia literal porque cambiaba el tono y reducía la urgencia. «Salga» ofrece una orden inmediata. «Evacúe» se conservará en el manual del personal, donde forma parte del procedimiento, pero no encabezará el mensaje dirigido al público. «Huya» no se utilizará porque puede transmitir pánico.

La elección de «edificio» define el espacio de acción sin exigir interpretación. La mención de la salida norte aparece en la primera oración para que nadie avance sin conocer la ruta. La prohibición ocupa una segunda unidad breve. Así, la secuencia del original se mantiene aunque la estructura verbal cambie.

Aplicación visual y sonora

El cartel dividirá el mensaje en dos bloques, con la ruta en la misma zona visual que la orden de salida. La grabación usará un ritmo firme y estable; no añadirá explicaciones entre instrucciones. El personal podrá repetir el mensaje, pero no sustituir «salga» por fórmulas improvisadas que resten claridad.

Verificación

El próximo simulacro observará el inicio del movimiento, la elección de la puerta y cualquier intento de volver por pertenencias. También se preguntará a una muestra qué acción recordó primero. Los resultados no se atribuirán únicamente al texto, porque la familiaridad con el edificio y la señal luminosa también influyen.

Registro

Marcus y la editora bilingüe dejan constancia de que la urgencia funcional tuvo prioridad sobre la coincidencia palabra por palabra. La adaptación preserva intención y orden, no introduce una salida distinta y evita un verbo asociado con pánico.

La documentación acompañará futuras actualizaciones. Su propósito es impedir que una formulación más burocrática se restaure por parecer prestigiosa. En seguridad pública, una frase elegante que ralentiza la acción es una frase peor.

Coordinación

La oficina de accesibilidad comprobará el orden de lectura en lectores de pantalla y la legibilidad con humo simulado. El equipo de instalaciones confirmará que «salida norte» coincide con cada rótulo del recorrido. Si una reforma cambia el nombre visible, se actualizarán a la vez el cartel, el audio y el guion del personal.

No se mezclará la versión pública con el manual técnico. Allí puede aparecer «iniciar la evacuación», porque quienes lo usan conocen el procedimiento. En el altavoz se mantendrá «salga». Las dos formulaciones comparten una finalidad, pero responden a audiencias y momentos distintos.

Cada modificación futura incluirá una razón, una persona responsable y una comprobación. Esta trazabilidad permite adaptar sin convertir la literalidad en criterio automático.`,
      },
    ],
  },
  'c2-expert-improvisation': {
    en: [
      {
        title: 'What the Two Reliable Stations Still Show',
        genre: 'live crisis-interview transcript',
        purpose: 'revise a public claim immediately when verified evidence changes',
        text: `HOST: Dr. Salma Idris, the morning report said all three monitoring stations showed the same upward trend. Is that enough to confirm a regional increase?

SALMA: Three independent stations pointing in the same direction would strengthen that conclusion, although the duration is still short. The responsible wording is that the readings are consistent with a regional increase, not that they prove its cause.

HOST: I need to interrupt. Our verification desk has received an update from the laboratory. Station West used a miscalibrated sensor for the last forty-eight hours. Its readings have been declared invalid. Does that make your statement false?

SALMA: It changes an important part of it. That new information weakens the three-station comparison, and I retract that comparison. It does not erase the readings from North and Central.

HOST: But one of your three sources was wrong.

SALMA: One source is invalid for this inference. “Invalid” means we cannot use those readings to support the comparison because the instrument was not measuring within specification. “False” would be a stronger claim about what actually happened in the region. The calibration failure does not tell us that the underlying conditions moved in the opposite direction.

HOST: So what can you still say with confidence?

SALMA: The two reliable stations still point in the same direction. Formally, the remaining evidence is consistent with an upward trend at those locations. We no longer have three-station coverage, so I would not generalize as broadly across the region.

HOST: Critics will say experts always retreat into cautious language when challenged.

SALMA: Caution should change with the evidence. Keeping the original claim after a verified update would not be confidence; it would be refusal to correct the record. The useful question now is whether North and Central are responding to the same condition and how quickly West can be recalibrated.

HOST: Are residents at risk tonight?

SALMA: The alert protocol is based on thresholds at each functioning station, not on the regional comparison I have just withdrawn. Neither reliable station has crossed the emergency threshold. Local precautions remain in place while technicians inspect West.

HOST: Can you rule out an increase?

SALMA: No. I can say that two valid series rise, one series cannot currently be used, and the available period is limited. Anything beyond that would be speculation.

HOST: Final answer: was the morning report misleading?

SALMA: Its factual premise about West is no longer valid. The report should be corrected. What remains known is narrower: two reliable stations show an upward movement, no functioning station has crossed the emergency threshold, and the cause has not been established. That is the basis for the next decision.

HOST: And if West is recalibrated tomorrow?

SALMA: We begin a new valid series. We do not fill the missing period by pretending the repaired instrument measured it.`,
      },
      {
        title: 'Correction Note Following the Live Interview',
        genre: 'scientific agency public correction',
        purpose: 'state what was withdrawn, what remains known, and what action follows',
        text: `Summary

This morning’s bulletin stated that all three regional monitoring stations showed the same upward trend. During a live interview, the agency received a verified laboratory update: the sensor at Station West had been miscalibrated for forty-eight hours. Its readings for that period are invalid and must not be used in the regional comparison.

Correction

The agency retracts the three-station comparison. Dr. Salma Idris corrected the claim during the broadcast as soon as the update was confirmed.

“Invalid” does not mean that every number displayed by Station West is known to be the opposite of reality. It means the readings cannot support the inference for which they were cited because the instrument operated outside its required calibration. Describing them simply as “false” would make a stronger assertion about real conditions than the current evidence permits.

What remains known

Stations North and Central are functioning within specification. Their readings continue to move upward over the observed period. The remaining evidence is consistent with an upward trend at those two locations. It does not provide the same regional coverage as three independent stations, and the agency will not generalize it to the entire area without additional data.

Neither functioning station has crossed the emergency threshold. Existing local precautions remain in effect. No new regional restriction is being introduced on the basis of the incomplete comparison.

Next actions

Technicians have removed the West sensor from operational reporting and begun recalibration checks. The agency will examine when the fault began, whether earlier West data were affected, and whether a replacement instrument can be installed. North and Central will continue reporting on their normal schedule.

The next bulletin will separate station-level observations from regional interpretations. It will identify the number of valid stations behind each claim and mark any series undergoing quality review.

Why the wording changed

The morning premise changed when verified evidence arrived. A correction that merely deleted West without narrowing the conclusion would have preserved an inference no longer supported. The agency therefore states both the retraction and the residual evidence.

Uncertainty is not a reason to stop communicating. It is a reason to define the boundary of each statement. At present, the central question is not whether the discredited reading proves the entire event unreal. It is what the two reliable stations indicate, what cannot be inferred without West, and what measurements are needed next.

This note replaces the three-station claim in all public copies of the bulletin. Archived versions will carry a visible link to the correction rather than disappearing from the record.

Questions received

Several readers asked whether removing West means averaging North and Central to recreate a regional value. The agency will not do so. Two valid locations cannot stand in automatically for a third with different conditions. Others asked whether the repaired sensor can supply the missing period. Recalibration restores future measurement; it does not recover observations that were never made reliably.

These limits will appear in tomorrow’s briefing alongside the usable series. The purpose is to prevent a visible gap from being filled with a convenient but unsupported estimate.`,
      },
    ],
    es: [
      {
        title: 'Minuto a minuto: una premisa cambia en directo',
        genre: 'crónica en vivo de una redacción',
        purpose: 'informar con precisión mientras nueva evidencia modifica una entrevista',
        text: `09:02 — El presentador abre con el informe de la mañana: tres estaciones de seguimiento muestran la misma tendencia ascendente. Pregunta a Salma si la coincidencia confirma un cambio regional. Ella responde que tres series independientes reforzarían la inferencia, aunque el periodo observado sigue siendo breve.

09:05 — La mesa de verificación recibe una actualización del laboratorio. Un sensor de la estación oeste estaba mal calibrado y sus lecturas de las últimas cuarenta y ocho horas no son válidas. El documento llega durante la entrevista y el presentador modifica la pregunta.

09:06 — Salma cambia de postura de forma explícita: «La nueva información debilita la comparación de tres estaciones. Retiro esa comparación, aunque esto no invalida las otras dos mediciones».

09:07 — El presentador pregunta si el informe anterior era falso. Salma distingue los términos. «No válido» significa que una lectura no puede utilizarse para esa inferencia porque el instrumento funcionó fuera de especificación. «Falso» sería una afirmación más fuerte sobre lo que realmente ocurrió. La mala calibración impide usar la serie; no demuestra que las condiciones reales fueran opuestas.

09:10 — La entrevista vuelve a los datos que permanecen. Las estaciones norte y central funcionan correctamente y aún apuntan en la misma dirección. La formulación técnica de Salma es «las pruebas restantes son compatibles con una tendencia ascendente en esos dos puntos». En directo, la resume así: «Las dos estaciones fiables todavía muestran un movimiento similar».

09:12 — Salma reduce el alcance geográfico de su conclusión. Sin la estación oeste, ya no sostiene que exista cobertura suficiente para hablar de toda la región. Ninguna de las dos estaciones válidas ha superado el umbral de emergencia, de modo que se mantienen las precauciones locales y no se anuncia una restricción regional nueva.

09:15 — Ante una pregunta sobre el riesgo, enumera lo conocido y evita especular: dos series válidas suben, una serie no puede usarse, el periodo es limitado y la causa no está establecida.

09:18 — La redacción corrige el titular. La versión original no se elimina; incorpora un aviso visible que enlaza la actualización. El nuevo encabezado dice: «Dos estaciones mantienen una tendencia ascendente; se retira la comparación regional tras un fallo de calibración».

09:24 — Técnicos confirman que revisarán el inicio de la avería y sustituirán temporalmente el sensor oeste.

La entrevista no terminó donde había comenzado. La respuesta experta no consistió en defender la primera frase ni en abandonar toda conclusión. Consistió en retirar una premisa, conservar la evidencia válida y volver a la cuestión central con un alcance menor.

09:31 — Una pregunta de la audiencia plantea si puede calcularse el valor regional promediando norte y central. Salma responde que dos ubicaciones no representan automáticamente a una tercera con condiciones distintas. La estación oeste iniciará una serie nueva cuando termine la calibración; la reparación no recuperará las mediciones que nunca se hicieron de forma fiable.`,
      },
      {
        title: 'Declaración tras la actualización de los sensores',
        genre: 'comunicado de una agencia científica',
        purpose: 'corregir el registro público sin borrar la evidencia que sigue siendo válida',
        text: `La agencia informa de una corrección al boletín emitido esta mañana. El documento original señalaba que tres estaciones de seguimiento mostraban la misma tendencia ascendente. Una actualización verificada posteriormente reveló que el sensor de la estación oeste estaba mal calibrado. Sus lecturas del periodo afectado no son válidas.

Retiramos la comparación de tres estaciones. La doctora Salma Idris comunicó ese cambio durante una entrevista en directo en cuanto el laboratorio confirmó la incidencia.

La palabra «no válido» tiene aquí un significado preciso. Los datos no pueden utilizarse para la inferencia regional porque el instrumento no cumplía las condiciones de medición. Esto no equivale a afirmar que todo lo ocurrido en esa zona sea «falso». Esa palabra implicaría una conclusión sobre la realidad que la avería, por sí sola, no permite establecer.

Las estaciones norte y central permanecen dentro de especificación. Las dos series fiables aún apuntan en la misma dirección. En términos formales, las pruebas restantes son compatibles con una tendencia ascendente en esos lugares. Sin embargo, ya no contamos con la cobertura de tres puntos y no extenderemos la conclusión a toda la región.

Ninguna estación operativa ha superado el umbral de emergencia. Continúan las medidas preventivas locales vigentes. La corrección de la comparación no activa una alerta nueva ni cancela las precauciones existentes.

El sensor oeste ha sido retirado del sistema operativo. El equipo técnico determinará cuándo comenzó la mala calibración, revisará datos anteriores e instalará un equipo provisional. Los otros dos puntos mantendrán su calendario normal de medición.

Los próximos informes separarán con claridad las observaciones de cada estación y las interpretaciones regionales. También indicarán cuántas series válidas respaldan cada afirmación. No se completarán los huecos mediante estimaciones no verificadas.

La llegada de nueva evidencia exige reformular, no improvisar certeza. Lo que aún se sabe es concreto: dos estaciones fiables registran un ascenso, una serie no puede utilizarse, el periodo observado es limitado y la causa no se ha determinado. Lo que ya no puede sostenerse es una comparación regional basada en tres fuentes válidas.

El boletín original permanecerá archivado con un enlace visible a esta corrección. Conservar el registro permite comprender qué información estaba disponible en cada momento. Corregirlo de forma explícita permite volver al asunto central —la evolución de las mediciones fiables— sin especulación ni defensa de una premisa superada.

Preguntas posteriores

Dos consultas proponen reconstruir el dato regional mediante el promedio de norte y central. La agencia no lo hará. Dos ubicaciones válidas no pueden representar automáticamente a una tercera con condiciones propias. Tampoco se rellenará el periodo perdido después de calibrar el sensor: la reparación permite iniciar nuevas mediciones, pero no recupera observaciones que nunca se obtuvieron de manera fiable.

El próximo parte mostrará el hueco de forma visible y explicará cuándo comienza la nueva serie oeste. Una ausencia explícita es más informativa que una continuidad fabricada.

La revisión técnica examinará también por qué el control de calibración no detectó antes la desviación. Ese análisis pertenece a la fiabilidad del sistema, no a la interpretación de la tendencia, y se publicará por separado para no mezclar causas instrumentales con condiciones ambientales.`,
      },
    ],
  },
});
