/**
 * Hand-authored target-language definitions for the A2-B1 lexical inventory.
 *
 * Keys reuse the canonical topic and one-based lexical position so definitions
 * stay stable even when a surface form has inflectional or regional variants.
 */

const definition = (en, es) => Object.freeze({
  en: `${en}.`,
  es: `${es}.`,
});

export const EN_ES_LEXICAL_DEFINITIONS_INTERMEDIATE = Object.freeze({
  'a2-errands-services:01': definition(
    'the written details that identify where someone lives or where an item should be delivered',
    'los datos escritos que indican dónde vive alguien o dónde debe entregarse un objeto',
  ),
  'a2-errands-services:02': definition(
    'the person or organization that dispatches a letter, parcel, or message',
    'la persona o entidad que manda una carta, un paquete o un mensaje',
  ),
  'a2-errands-services:03': definition(
    'an item or group of items wrapped or boxed for transport',
    'un objeto o conjunto de objetos envueltos o guardados en una caja para transportarlos',
  ),
  'a2-errands-services:04': definition(
    'a sequence of letters or numbers that identifies a delivery area',
    'una serie de números o letras que identifica una zona para el reparto de correo',
  ),
  'a2-errands-services:05': definition(
    'a document with spaces for information that a person must provide',
    'un documento con espacios donde una persona debe aportar información',
  ),
  'a2-errands-services:06': definition(
    'a staffed desk where customers request help or complete a transaction',
    'un puesto atendido donde la clientela pide ayuda o realiza una gestión',
  ),
  'a2-errands-services:07': definition(
    'a handwritten or electronic mark used to confirm identity or approval',
    'un trazo manuscrito o electrónico que confirma la identidad o la aprobación de alguien',
  ),
  'a2-errands-services:08': definition(
    'to go somewhere and take away something that is ready or waiting',
    'ir a un lugar para llevarse algo que ya está preparado o esperando',
  ),
  'a2-errands-services:09': definition(
    'a shipping service that records the progress of an item to its destination',
    'un servicio postal que permite consultar el recorrido de un objeto hasta su destino',
  ),
  'a2-errands-services:10': definition(
    'an optional field for extra delivery details such as a building, floor, or unit',
    'un campo opcional para añadir datos de entrega como el edificio, la planta o la vivienda',
  ),
  'a2-errands-services:11': definition(
    'the identifier for a specific home within a larger building',
    'el identificador de una vivienda concreta dentro de un edificio',
  ),
  'a2-errands-services:12': definition(
    'a scheduled period during which an item can be picked up',
    'un periodo programado durante el cual se puede retirar un objeto',
  ),
  'a2-errands-services:13': definition(
    'a unique code used to follow the location and status of a shipment',
    'un código único que permite consultar la ubicación y el estado de un envío',
  ),
  'a2-errands-services:14': definition(
    'to inspect the printed delivery information and make sure it is correct',
    'revisar los datos impresos de entrega para asegurarse de que son correctos',
  ),
  'a2-errands-services:15': definition(
    'a mailed item whose total weight is two kilograms',
    'un objeto enviado por correo cuyo peso total es de dos kilogramos',
  ),
  'a2-errands-services:16': definition(
    'to supply every required detail in a document',
    'aportar todos los datos obligatorios de un documento',
  ),
  'a2-errands-services:17': definition(
    'the part of the afternoon on the fourth weekday of the week',
    'la parte de la tarde del día miércoles',
  ),
  'a2-errands-services:18': definition(
    'to dispatch a wrapped item through the post',
    'despachar por correo un objeto envuelto para su envío',
  ),
  'a2-errands-services:19': definition(
    'a code that shows where a shipment stands at any moment',
    'un código que muestra dónde está un envío en cada momento',
  ),
  'a2-errands-services:20': definition(
    'to write the needed details in every space of a form',
    'escribir los datos necesarios en cada espacio de un impreso',
  ),
  'a2-errands-services:21': definition(
    'the act of bringing an ordered item to the person waiting for it',
    'el acto de llevar un artículo pedido a quien lo espera',
  ),
  'a2-errands-services:22': definition(
    'an instruction to put your signature in that exact spot',
    'una instrucción de poner la firma en ese punto exacto',
  ),
  'a2-errands-services:23': definition(
    'an official document that proves who a person is',
    'un documento oficial que acredita la identidad de una persona',
  ),
  'a2-errands-services:24': definition(
    'a question about the time a process needs to finish',
    'una pregunta sobre el tiempo que necesita un trámite para terminar',
  ),
  'a2-errands-services:25': definition(
    'a paper showing that something was handed over or paid',
    'un papel que muestra que algo fue entregado o pagado',
  ),
  'a2-errands-services:26': definition(
    'to collect a sent item from an office or locker',
    'recoger en una oficina o en una taquilla un objeto enviado',
  ),
  'a2-errands-services:27': definition(
    'the times of day when a service attends customers',
    'las franjas del día en que un servicio atiende al público',
  ),
  'a2-errands-services:28': definition(
    'physically present rather than by phone or message',
    'presente en el lugar en lugar de por teléfono o mensaje',
  ),

  'a2-work-school-basics:01': definition(
    'a specific piece of work given for study or employment',
    'un trabajo concreto que se encarga en los estudios o en el empleo',
  ),
  'a2-work-school-basics:02': definition(
    'the latest date or time by which something must be finished',
    'la fecha o la hora máxima en que algo debe estar terminado',
  ),
  'a2-work-school-basics:03': definition(
    'an organized list of planned activities and their times',
    'una lista organizada de actividades previstas y las horas en que se realizan',
  ),
  'a2-work-school-basics:04': definition(
    'a planned gathering where people discuss, work, or make decisions together',
    'un encuentro programado para conversar, trabajar o tomar decisiones en grupo',
  ),
  'a2-work-school-basics:05': definition(
    'a person who works alongside someone in the same organization or profession',
    'una persona que trabaja con otra en la misma organización o profesión',
  ),
  'a2-work-school-basics:06': definition(
    'an organized series of lessons about a particular subject',
    'una serie organizada de clases sobre una materia determinada',
  ),
  'a2-work-school-basics:07': definition(
    'to formally deliver work so that it can be reviewed or assessed',
    'presentar formalmente un trabajo para que sea revisado o evaluado',
  ),
  'a2-work-school-basics:08': definition(
    'to arrange a planned event for a different date or time',
    'organizar un evento previsto para una fecha o una hora diferente',
  ),
  'a2-work-school-basics:09': definition(
    'final due dates that fall at the same time or very close together',
    'fechas de entrega finales que caen al mismo tiempo o con muy poca diferencia',
  ),
  'a2-work-school-basics:10': definition(
    'a spoken report prepared and delivered jointly by several people',
    'una exposición oral preparada y realizada conjuntamente por varias personas',
  ),
  'a2-work-school-basics:11': definition(
    'to complete the visual pages used to support a talk',
    'completar las páginas visuales que sirven de apoyo a una exposición',
  ),
  'a2-work-school-basics:12': definition(
    'to change an arrangement in response to new information or needs',
    'modificar una organización para adaptarla a nueva información o nuevas necesidades',
  ),
  'a2-work-school-basics:13': definition(
    'to hand in a structured summary of ideas before producing the full work',
    'presentar un resumen estructurado de ideas antes de elaborar el trabajo completo',
  ),
  'a2-work-school-basics:14': definition(
    'a finished document containing every required section and detail',
    'un documento terminado que contiene todas las secciones y los datos exigidos',
  ),
  'a2-work-school-basics:15': definition(
    'to change the final date by which work must be delivered',
    'modificar el último día establecido para entregar un trabajo',
  ),
  'a2-work-school-basics:16': definition(
    'a brief review at the start of the week to discuss progress and priorities',
    'una revisión breve al inicio de la semana para comentar avances y prioridades',
  ),
  'a2-work-school-basics:17': definition(
    'to check and agree on the days when events will happen',
    'revisar y aceptar los días en que sucederán los eventos',
  ),
  'a2-work-school-basics:18': definition(
    'required to be delivered by the stated Tuesday',
    'con entrega obligatoria para el martes indicado',
  ),
  'a2-work-school-basics:19': definition(
    'shared work completed by a group of classmates or colleagues',
    'trabajo conjunto realizado por un grupo de compañeros',
  ),
  'a2-work-school-basics:20': definition(
    'to write down important information while listening',
    'anotar la información importante mientras se escucha',
  ),
  'a2-work-school-basics:21': definition(
    'a document that summarizes the progress of each week',
    'un documento que resume los avances de cada semana',
  ),
  'a2-work-school-basics:22': definition(
    'away from work or classes for a period of rest',
    'ausente del trabajo o de las clases por un periodo de descanso',
  ),
  'a2-work-school-basics:23': definition(
    'to request assistance when a task is too hard alone',
    'solicitar asistencia cuando una tarea resulta difícil en solitario',
  ),
  'a2-work-school-basics:24': definition(
    'to begin exactly at the agreed hour',
    'comenzar exactamente a la hora acordada',
  ),
  'a2-work-school-basics:25': definition(
    'a message sent back in answer to an earlier one',
    'un mensaje enviado de vuelta en respuesta a otro anterior',
  ),
  'a2-work-school-basics:26': definition(
    'to complete a task before the expected time',
    'completar una tarea antes de la hora prevista',
  ),
  'a2-work-school-basics:27': definition(
    'the person who directs and supervises my work',
    'la persona que dirige y supervisa mi trabajo',
  ),
  'a2-work-school-basics:28': definition(
    'to review material in preparation for a test',
    'repasar contenidos en preparación de una prueba',
  ),

  'a2-health:01': definition(
    'pain or pressure felt in any part of the head',
    'dolor o presión que se siente en alguna parte de la cabeza',
  ),
  'a2-health:02': definition(
    'a body temperature above the normal range, usually caused by illness',
    'una temperatura corporal superior a la normal, generalmente causada por una enfermedad',
  ),
  'a2-health:03': definition(
    'a sudden forceful release of air from the lungs through the throat',
    'una expulsión brusca de aire de los pulmones a través de la garganta',
  ),
  'a2-health:04': definition(
    'written or electronic authorization from a clinician for a medicine or treatment',
    'una autorización escrita o electrónica de un profesional sanitario para un medicamento o tratamiento',
  ),
  'a2-health:05': definition(
    'a place where medicines are prepared or sold and professional advice is available',
    'un establecimiento donde se preparan o venden medicamentos y se ofrece asesoramiento profesional',
  ),
  'a2-health:06': definition(
    'to stop physical or mental activity for a time in order to recover',
    'interrumpir la actividad física o mental durante un tiempo para recuperarse',
  ),
  'a2-health:07': definition(
    'an arranged time to meet a professional for care or advice',
    'una hora acordada para recibir atención o asesoramiento de un profesional',
  ),
  'a2-health:08': definition(
    'an immune reaction to a substance that is normally harmless',
    'una reacción del sistema inmunitario ante una sustancia que normalmente es inofensiva',
  ),
  'a2-health:09': definition(
    'pain or irritation in the passage between the mouth and the neck',
    'dolor o irritación en la zona que comunica la boca con el cuello',
  ),
  'a2-health:10': definition(
    'a body temperature only slightly above the normal range',
    'una temperatura corporal solo un poco superior a la normal',
  ),
  'a2-health:11': definition(
    'stored information about past conditions, tests, medicines, and care',
    'información archivada sobre enfermedades, pruebas, medicamentos y cuidados anteriores',
  ),
  'a2-health:12': definition(
    'a potentially dangerous immune reaction caused by taking a medicine',
    'una reacción inmunitaria potencialmente peligrosa provocada por un medicamento',
  ),
  'a2-health:13': definition(
    'to begin showing irritated, discolored, or raised areas on the skin',
    'empezar a mostrar zonas irritadas, descoloridas o elevadas en la piel',
  ),
  'a2-health:14': definition(
    'the written summary of symptoms, findings, and advice from a consultation',
    'el resumen escrito de los síntomas, hallazgos y recomendaciones de una consulta',
  ),
  'a2-health:15': definition(
    'an examination of information or results by a qualified healthcare professional',
    'el examen de información o resultados por parte de un profesional sanitario cualificado',
  ),
  'a2-health:16': definition(
    'the medicine or care normally followed for an existing condition',
    'el medicamento o cuidado que se sigue normalmente para una enfermedad existente',
  ),
  'a2-health:17': definition(
    'body signs that need immediate medical attention',
    'señales del cuerpo que exigen atención médica inmediata',
  ),
  'a2-health:18': definition(
    'to reach the medical center by phone or message',
    'comunicarse con el centro médico por teléfono o por mensaje',
  ),
  'a2-health:19': definition(
    'said to report feeling unwell',
    'se dice para comunicar que uno no se encuentra bien',
  ),
  'a2-health:20': definition(
    'from that day in the past until the present moment',
    'desde aquel día pasado hasta el momento presente',
  ),
  'a2-health:21': definition(
    'to improve in health after being unwell',
    'experimentar una mejoría de salud después de estar indispuesto',
  ),
  'a2-health:22': definition(
    'discomfort that is light and easy to bear',
    'una molestia ligera y fácil de soportar',
  ),
  'a2-health:23': definition(
    'to swallow medicine that reduces pain',
    'tragar un medicamento que reduce el dolor',
  ),
  'a2-health:24': definition(
    'an official card that identifies a patient in the health system',
    'una tarjeta oficial que identifica al paciente ante el sistema sanitario',
  ),
  'a2-health:25': definition(
    'to arrange a fixed time to see a professional',
    'concertar una hora fija para ver a un profesional',
  ),
  'a2-health:26': definition(
    'two times within each period of twenty-four hours',
    'dos veces dentro de cada periodo de veinticuatro horas',
  ),
  'a2-health:27': definition(
    'to remain in your house instead of going out',
    'permanecer en la vivienda en lugar de salir',
  ),
  'a2-health:28': definition(
    'to swallow clear liquid to keep the body hydrated',
    'ingerir líquido transparente para mantener el cuerpo hidratado',
  ),

  'a2-travel-problems:01': definition(
    'a period of waiting because something happens later than planned',
    'un periodo de espera porque algo sucede más tarde de lo previsto',
  ),
  'a2-travel-problems:02': definition(
    'officially stopped so that a planned service or event will not take place',
    'suspendido oficialmente, de modo que un servicio o evento previsto no se realizará',
  ),
  'a2-travel-problems:03': definition(
    'unable to be found or no longer in the possession of its owner',
    'que no se puede encontrar o ya no está en poder de su dueño',
  ),
  'a2-travel-problems:04': definition(
    'the bags and cases used to carry personal belongings on a journey',
    'las bolsas y maletas usadas para llevar objetos personales durante un viaje',
  ),
  'a2-travel-problems:05': definition(
    'a formal statement that service was unsatisfactory and should be corrected',
    'una declaración formal de que un servicio fue insatisfactorio y debe corregirse',
  ),
  'a2-travel-problems:06': definition(
    'a substitute supplied instead of something broken, missing, or unavailable',
    'un sustituto que se proporciona en lugar de algo roto, perdido o no disponible',
  ),
  'a2-travel-problems:07': definition(
    'money returned because a purchase or service was not provided as agreed',
    'dinero devuelto porque una compra o un servicio no se proporcionó según lo acordado',
  ),
  'a2-travel-problems:08': definition(
    'the next transport service in a journey, reached by transferring from another one',
    'el siguiente medio de transporte de un viaje, al que se accede cambiando desde otro',
  ),
  'a2-travel-problems:09': definition(
    'to fail to board the next planned service, often because the earlier one was late',
    'no lograr subir al siguiente transporte previsto, normalmente porque el anterior llegó tarde',
  ),
  'a2-travel-problems:10': definition(
    'luggage handed to a carrier for transport outside the passenger cabin',
    'equipaje entregado a la compañía para viajar fuera de la cabina de pasajeros',
  ),
  'a2-travel-problems:11': definition(
    'a label showing where a piece of baggage should be sent',
    'una etiqueta que indica adónde debe enviarse una pieza de equipaje',
  ),
  'a2-travel-problems:12': definition(
    'a different building or section within an airport or transport hub',
    'un edificio o sector diferente dentro de un aeropuerto o centro de transporte',
  ),
  'a2-travel-problems:13': definition(
    'the unique identifier printed on a baggage receipt',
    'el identificador único impreso en el resguardo del equipaje',
  ),
  'a2-travel-problems:14': definition(
    'a code that identifies a service case and allows its progress to be checked',
    'un código que identifica una gestión y permite consultar su progreso',
  ),
  'a2-travel-problems:15': definition(
    'an alternative air journey provided when the original one is unavailable',
    'un viaje aéreo alternativo ofrecido cuando el original no está disponible',
  ),
  'a2-travel-problems:16': definition(
    'the scheduled moment when passengers begin entering an aircraft',
    'el momento previsto en que los pasajeros empiezan a subir a un avión',
  ),
  'a2-travel-problems:17': definition(
    'the act of bringing checked luggage to its owner',
    'el acto de llevar el equipaje facturado hasta su dueño',
  ),
  'a2-travel-problems:18': definition(
    'the airport building marked with the third letter of the alphabet',
    'el edificio aeroportuario marcado con la tercera letra del alfabeto',
  ),
  'a2-travel-problems:19': definition(
    'said to report that an air journey is delayed',
    'se dice para informar de que un viaje aéreo va retrasado',
  ),
  'a2-travel-problems:20': definition(
    'to arrive too late to board a rail service',
    'llegar demasiado tarde para montar en un servicio ferroviario',
  ),
  'a2-travel-problems:21': definition(
    'a question looking for an alternative rail service',
    'una pregunta en busca de un servicio ferroviario alternativo',
  ),
  'a2-travel-problems:22': definition(
    'the final service of the day, with no later option',
    'el servicio final del día, sin opciones posteriores',
  ),
  'a2-travel-problems:23': definition(
    'a coach that travels through the hours of darkness',
    'un autocar que viaja durante las horas de oscuridad',
  ),
  'a2-travel-problems:24': definition(
    'a marked line where taxis wait for passengers',
    'una zona señalada donde los taxis esperan viajeros',
  ),
  'a2-travel-problems:25': definition(
    'to search for luggage that has not appeared',
    'buscar el equipaje que todavía no aparece',
  ),
  'a2-travel-problems:26': definition(
    'a sudden dangerous situation that demands fast action',
    'una situación súbita y peligrosa que exige actuar con rapidez',
  ),
  'a2-travel-problems:27': definition(
    'a question asking what event has just taken place',
    'una pregunta por el hecho que acaba de ocurrir',
  ),
  'a2-travel-problems:28': definition(
    'at the counter that answers travelers’ questions',
    'en el mostrador que responde las dudas de los viajeros',
  ),

  'a2-past-stories:01': definition(
    'quickly and unexpectedly, without warning',
    'de forma rápida e inesperada, sin aviso previo',
  ),
  'a2-past-stories:02': definition(
    'at a later time following the event just mentioned',
    'en un momento posterior al hecho que se acaba de mencionar',
  ),
  'a2-past-stories:03': definition(
    'during the same period that another action or situation continues',
    'durante el mismo periodo en que continúa otra acción o situación',
  ),
  'a2-past-stories:04': definition(
    'a way to state that an event took place at a particular time or place',
    'una forma de afirmar que un suceso tuvo lugar en un momento o lugar determinado',
  ),
  'a2-past-stories:05': definition(
    'a way to say that information returned to the speaker’s memory',
    'una forma de decir que una información volvió a la memoria de quien habla',
  ),
  'a2-past-stories:06': definition(
    'a way to say that the speaker chose one course of action after considering it',
    'una forma de decir que quien habla eligió una acción después de considerarla',
  ),
  'a2-past-stories:07': definition(
    'a way to say that the speaker reached a destination',
    'una forma de decir que quien habla alcanzó su destino',
  ),
  'a2-past-stories:08': definition(
    'used when a favorable event prevents or reduces a difficult result',
    'se usa cuando un hecho favorable evita o reduce una consecuencia difícil',
  ),
  'a2-past-stories:09': definition(
    'the scheduled road service did not operate',
    'el servicio previsto para ese trayecto no llegó a circular',
  ),
  'a2-past-stories:10': definition(
    'the device lost all remaining electrical power and stopped working',
    'el dispositivo perdió toda la energía eléctrica disponible y dejó de funcionar',
  ),
  'a2-past-stories:11': definition(
    'to restore electrical power to a mobile device by connecting it to a source',
    'devolver energía eléctrica a un dispositivo móvil conectándolo a una fuente',
  ),
  'a2-past-stories:12': definition(
    'a rail service that covers short distances within a city or region',
    'un servicio ferroviario que recorre distancias cortas dentro de una ciudad o región',
  ),
  'a2-past-stories:13': definition(
    'during the initial stage, before the situation changed or became clearer',
    'durante la etapa inicial, antes de que la situación cambiara o quedara más clara',
  ),
  'a2-past-stories:14': definition(
    'in the period immediately following the event already described',
    'en el periodo inmediatamente posterior al hecho ya descrito',
  ),
  'a2-past-stories:15': definition(
    'to choose a different course of action when the original one is no longer possible',
    'elegir otra manera de actuar cuando la original ya no es posible',
  ),
  'a2-past-stories:16': definition(
    'to arrive at the land beside the sea',
    'alcanzar la zona de tierra situada junto al mar',
  ),
  'a2-past-stories:17': definition(
    'during the evening period already mentioned',
    'durante la franja de tarde ya mencionada',
  ),
  'a2-past-stories:18': definition(
    'simple to understand or keep up with',
    'sencillo de comprender o de seguir sin esfuerzo',
  ),
  'a2-past-stories:19': definition(
    'the calendar year before the current one',
    'el año calendario anterior al actual',
  ),
  'a2-past-stories:20': definition(
    'used to place events in the speaker’s childhood',
    'sirve para situar hechos en la infancia de quien habla',
  ),
  'a2-past-stories:21': definition(
    'a point in time twenty-four months back',
    'un momento situado veinticuatro meses atrás',
  ),
  'a2-past-stories:22': definition(
    'on some afternoon without saying exactly which',
    'en una franja de tarde cualquiera, sin concretar cuál',
  ),
  'a2-past-stories:23': definition(
    'finally, after everything else has happened',
    'finalmente, después de que todo lo demás haya ocurrido',
  ),
  'a2-past-stories:24': definition(
    'to narrate events so others can follow them',
    'narrar hechos para que otras personas puedan seguirlos',
  ),
  'a2-past-stories:25': definition(
    'said when making the acquaintance of a friend',
    'se dice al conocer por primera vez a una amiga',
  ),
  'a2-past-stories:26': definition(
    'describes a conversation that lasted a very long time',
    'describe una conversación que duró muchísimo tiempo',
  ),
  'a2-past-stories:27': definition(
    'an instant that made everyone laugh',
    'un instante que hizo reír a todas las personas presentes',
  ),
  'a2-past-stories:28': definition(
    'to return to a place visited before',
    'regresar a un lugar visitado anteriormente',
  ),

  'a2-opinions:01': definition(
    'used to mark a statement as the speaker’s personal view',
    'se usa para presentar una afirmación como el punto de vista personal de quien habla',
  ),
  'a2-opinions:02': definition(
    'a way to say that the speaker favors one choice over the alternatives',
    'una forma de decir que quien habla favorece una opción frente a las demás',
  ),
  'a2-opinions:03': definition(
    'of higher quality, value, or suitability when compared with something else',
    'de mayor calidad, valor o conveniencia al compararlo con otra cosa',
  ),
  'a2-opinions:04': definition(
    'introduces the cause or explanation for a statement',
    'introduce la causa o explicación de una afirmación',
  ),
  'a2-opinions:05': definition(
    'introduces information that contrasts with what was just said',
    'introduce información que contrasta con lo que se acaba de decir',
  ),
  'a2-opinions:06': definition(
    'a way to say that the speaker accepts or shares a view',
    'una forma de decir que quien habla acepta o comparte una opinión',
  ),
  'a2-opinions:07': definition(
    'a way to say that the speaker does not accept or share a view',
    'una forma de decir que quien habla no acepta ni comparte una opinión',
  ),
  'a2-opinions:08': definition(
    'used to present an opinion cautiously as a personal impression',
    'se usa para presentar una opinión con cautela como una impresión personal',
  ),
  'a2-opinions:09': definition(
    'the way fictional people are revealed, changed, or made more complex',
    'la manera en que los personajes ficticios se revelan, cambian o adquieren complejidad',
  ),
  'a2-opinions:10': definition(
    'the speed at which events and information move through a narrative',
    'la velocidad con la que avanzan los hechos y la información de un relato',
  ),
  'a2-opinions:11': definition(
    'the ability of a work or idea to provoke worthwhile conversation',
    'la capacidad de una obra o idea para generar una conversación interesante',
  ),
  'a2-opinions:12': definition(
    'providing greater enjoyment or amusement than another option',
    'que proporciona mayor diversión o disfrute que otra opción',
  ),
  'a2-opinions:13': definition(
    'leaving additional ideas, questions, or interpretations for conversation',
    'que deja ideas, preguntas o interpretaciones adicionales para conversar',
  ),
  'a2-opinions:14': definition(
    'the earlier of two movies being compared',
    'la obra cinematográfica anterior de las dos que se comparan',
  ),
  'a2-opinions:15': definition(
    'the later of two movies being compared',
    'la obra cinematográfica posterior de las dos que se comparan',
  ),
  'a2-opinions:16': definition(
    'to show a movie to an audience using a projector or display',
    'mostrar una obra cinematográfica a un público mediante un proyector o una pantalla',
  ),
  'a2-opinions:17': definition(
    'the calendar month after the current one',
    'el mes calendario posterior al actual',
  ),
  'a2-opinions:18': definition(
    'said to accept that an argument is justified',
    'se dice para aceptar que un argumento está justificado',
  ),
  'a2-opinions:19': definition(
    'used to introduce a personal opinion',
    'se usa para introducir una apreciación personal',
  ),
  'a2-opinions:20': definition(
    'marks a view as belonging to the speaker',
    'marca una valoración como propia de quien habla',
  ),
  'a2-opinions:21': definition(
    'higher in quality than every other one compared',
    'de mayor calidad que todos los demás comparados',
  ),
  'a2-opinions:22': definition(
    'lower in quality when compared with another one',
    'de menor calidad al compararlo con otro',
  ),
  'a2-opinions:23': definition(
    'expresses strong enjoyment of something',
    'expresa un gran disfrute hacia algo',
  ),
  'a2-opinions:24': definition(
    'expresses dislike of something',
    'expresa desagrado hacia algo',
  ),
  'a2-opinions:25': definition(
    'a question asking for another person’s opinion',
    'una pregunta por la opinión de la otra persona',
  ),
  'a2-opinions:26': definition(
    'a cautious way to concede part of an argument',
    'una manera cauta de conceder parte de un argumento',
  ),
  'a2-opinions:27': definition(
    'exactly equal to the thing being compared',
    'exactamente igual a aquello con lo que se compara',
  ),
  'a2-opinions:28': definition(
    'not equal to the thing being compared',
    'no igual a aquello con lo que se compara',
  ),

  'b1-narratives:01': definition(
    'an event that produces a major and lasting change in a situation',
    'un acontecimiento que produce un cambio importante y duradero en una situación',
  ),
  'b1-narratives:02': definition(
    'earlier facts and circumstances needed to understand a situation',
    'los hechos y circunstancias anteriores necesarios para comprender una situación',
  ),
  'b1-narratives:03': definition(
    'the order in which events occur or are presented',
    'el orden en que suceden o se presentan los acontecimientos',
  ),
  'b1-narratives:04': definition(
    'the final result or consequence of a process or event',
    'el efecto o la consecuencia final de un proceso o acontecimiento',
  ),
  'b1-narratives:05': definition(
    'to become aware of a fact or understand something clearly',
    'llegar a comprender con claridad un hecho que antes no se percibía',
  ),
  'b1-narratives:06': definition(
    'during the same period, while another event is happening',
    'durante el mismo periodo en que está ocurriendo otro hecho',
  ),
  'b1-narratives:07': definition(
    'after a period of time, effort, or repeated events',
    'después de un periodo de tiempo, esfuerzo o hechos repetidos',
  ),
  'b1-narratives:08': definition(
    'to think about past events from a later point in life',
    'pensar en hechos pasados desde un momento posterior de la vida',
  ),
  'b1-narratives:09': definition(
    'a participatory learning event organized for people in a local area',
    'una actividad participativa de aprendizaje organizada para personas de una zona local',
  ),
  'b1-narratives:10': definition(
    'in the private area where work happens without being seen by the audience',
    'en el ámbito privado donde se trabaja sin que lo vea el público',
  ),
  'b1-narratives:11': definition(
    'to guide an organized period of teaching, discussion, or practice',
    'guiar un periodo organizado de enseñanza, debate o práctica',
  ),
  'b1-narratives:12': definition(
    'to organize and direct a formal group discussion',
    'organizar y conducir un debate formal en grupo',
  ),
  'b1-narratives:13': definition(
    'reactions and suggestions provided by people who attended an activity',
    'reacciones y sugerencias aportadas por quienes participaron en una actividad',
  ),
  'b1-narratives:14': definition(
    'to alter the structure or method used for an activity',
    'modificar la estructura o el método utilizado en una actividad',
  ),
  'b1-narratives:15': definition(
    'the professional path or field toward which a person is moving',
    'el camino o ámbito profesional hacia el que avanza una persona',
  ),
  'b1-narratives:16': definition(
    'an event that determines what will happen next',
    'un acontecimiento que determina lo que sucederá a continuación',
  ),
  'b1-narratives:17': definition(
    'used to introduce the consequence of a previous action or situation',
    'se usa para introducir la consecuencia de una acción o situación anterior',
  ),
  'b1-narratives:18': definition(
    'the selected and arranged version of an audio program after production work',
    'la versión seleccionada y ordenada de un programa de audio tras el trabajo de producción',
  ),

  'b1-problem-solving:01': definition(
    'the underlying reason that creates a problem rather than one of its symptoms',
    'el motivo profundo que origina un problema y no uno de sus síntomas',
  ),
  'b1-problem-solving:02': definition(
    'one possible choice among several courses of action',
    'una posibilidad que puede elegirse entre varias maneras de actuar',
  ),
  'b1-problem-solving:03': definition(
    'a limitation that restricts what can be done or chosen',
    'un límite que reduce lo que se puede hacer o elegir',
  ),
  'b1-problem-solving:04': definition(
    'a matter treated as more important or urgent than others',
    'un asunto que se considera más importante o urgente que los demás',
  ),
  'b1-problem-solving:05': definition(
    'to put forward an idea or course of action for consideration',
    'presentar una idea o manera de actuar para que sea considerada',
  ),
  'b1-problem-solving:06': definition(
    'to assess quality or suitability by applying relevant criteria',
    'valorar la calidad o conveniencia mediante criterios pertinentes',
  ),
  'b1-problem-solving:07': definition(
    'a disadvantage accepted in order to gain a different benefit',
    'una desventaja que se acepta para obtener otro beneficio',
  ),
  'b1-problem-solving:08': definition(
    'the immediate action needed to move a process forward',
    'la acción inmediata necesaria para hacer avanzar un proceso',
  ),
  'b1-problem-solving:09': definition(
    'the money still available after earlier expenses have been paid',
    'el dinero que sigue disponible después de pagar los gastos anteriores',
  ),
  'b1-problem-solving:10': definition(
    'the number of unpaid helpers who actually attend an activity',
    'la cantidad de personas colaboradoras sin sueldo que acuden realmente a una actividad',
  ),
  'b1-problem-solving:11': definition(
    'an enclosed place suitable for holding an event away from the weather',
    'un lugar cerrado adecuado para celebrar un evento protegido del tiempo',
  ),
  'b1-problem-solving:12': definition(
    'useful tools or devices that are not necessary for the main activity',
    'herramientas o aparatos útiles que no son necesarios para la actividad principal',
  ),
  'b1-problem-solving:13': definition(
    'the essential activities that must remain in an event plan',
    'las actividades esenciales que deben mantenerse en el plan de un evento',
  ),
  'b1-problem-solving:14': definition(
    'the expense and practical possibility of a proposal considered together',
    'el gasto y la posibilidad práctica de una propuesta considerados conjuntamente',
  ),
  'b1-problem-solving:15': definition(
    'to place possible choices in order according to stated criteria',
    'colocar las posibles elecciones en orden según unos criterios establecidos',
  ),
  'b1-problem-solving:16': definition(
    'to secure the use of a large room for a particular date and time',
    'asegurar el uso de una sala grande para una fecha y una hora determinadas',
  ),
  'b1-problem-solving:17': definition(
    'to reduce the duration of an event by removing or combining parts',
    'reducir la duración de un evento eliminando o combinando partes',
  ),
  'b1-problem-solving:18': definition(
    'to give a named person responsibility for a task or result',
    'dar a una persona concreta la responsabilidad de una tarea o un resultado',
  ),

  'b1-media-news:01': definition(
    'a short title that summarizes a news story and attracts attention',
    'un título breve que resume una noticia y llama la atención',
  ),
  'b1-media-news:02': definition(
    'the person, document, or organization from which information originates',
    'la persona, documento o entidad de donde procede una información',
  ),
  'b1-media-news:03': definition(
    'a statement presented as true and requiring support',
    'una declaración presentada como verdadera que necesita respaldo',
  ),
  'b1-media-news:04': definition(
    'facts or material that help prove or disprove an idea',
    'hechos o materiales que ayudan a demostrar o refutar una idea',
  ),
  'b1-media-news:05': definition(
    'a preference or distortion that prevents fair presentation of information',
    'una preferencia o distorsión que impide presentar la información de manera imparcial',
  ),
  'b1-media-news:06': definition(
    'a factual account that presents findings about an event or issue',
    'un relato basado en hechos que presenta hallazgos sobre un suceso o asunto',
  ),
  'b1-media-news:07': definition(
    'to check accuracy against reliable or authoritative information',
    'comprobar la exactitud mediante información fiable o autorizada',
  ),
  'b1-media-news:08': definition(
    'surrounding facts needed to interpret information correctly',
    'los hechos que rodean una información y permiten interpretarla correctamente',
  ),
  'b1-media-news:09': definition(
    'online content that is shared very rapidly by many people',
    'contenido en línea que muchas personas comparten con gran rapidez',
  ),
  'b1-media-news:10': definition(
    'a shutdown with no planned reopening',
    'una interrupción de la actividad sin reapertura prevista',
  ),
  'b1-media-news:11': definition(
    'the first official message that communicated the relevant information',
    'el primer mensaje oficial que comunicó la información pertinente',
  ),
  'b1-media-news:12': definition(
    'a situation in which only part of a place or service is unavailable',
    'una situación en la que solo una parte de un lugar o servicio no está disponible',
  ),
  'b1-media-news:13': definition(
    'information established as accurate by reliable evidence',
    'información cuya exactitud ha quedado establecida mediante pruebas fiables',
  ),
  'b1-media-news:14': definition(
    'a conclusion that is not justified by the available information',
    'una conclusión que no está justificada por la información disponible',
  ),
  'b1-media-news:15': definition(
    'to add a clickable reference to the official announcement',
    'añadir un acceso que permita abrir el comunicado oficial',
  ),
  'b1-media-news:16': definition(
    'to make a public statement that replaces or clarifies inaccurate information',
    'hacer pública una aclaración que sustituye o corrige información inexacta',
  ),
  'b1-media-news:17': definition(
    'unavailable for a limited period with an expected reopening',
    'no disponible durante un periodo limitado, con una reapertura prevista',
  ),
  'b1-media-news:18': definition(
    'to continue operating or being accessible',
    'continuar funcionando o estando accesible',
  ),

  'b1-culture:01': definition(
    'an established social practice followed by a group or community',
    'una práctica social establecida que sigue un grupo o una comunidad',
  ),
  'b1-culture:02': definition(
    'a belief about what should happen or how someone should behave',
    'una creencia sobre lo que debería suceder o cómo debería comportarse alguien',
  ),
  'b1-culture:03': definition(
    'the accepted conventions for polite behavior in a social setting',
    'las normas aceptadas de comportamiento cortés en una situación social',
  ),
  'b1-culture:04': definition(
    'an act or subject that a community strongly discourages for social reasons',
    'un acto o tema que una comunidad desaprueba firmemente por motivos sociales',
  ),
  'b1-culture:05': definition(
    'the feeling of being accepted and included in a group',
    'la sensación de ser aceptado e incluido en un grupo',
  ),
  'b1-culture:06': definition(
    'to change behavior or expectations to suit a new situation',
    'cambiar el comportamiento o las expectativas para ajustarse a una situación nueva',
  ),
  'b1-culture:07': definition(
    'showing consideration for the feelings, rights, or customs of others',
    'que muestra consideración por los sentimientos, derechos o costumbres de otras personas',
  ),
  'b1-culture:08': definition(
    'an incorrect interpretation that causes confusion between people',
    'una interpretación equivocada que causa confusión entre personas',
  ),
  'b1-culture:09': definition(
    'to reach a place before the expected or agreed time',
    'alcanzar un lugar antes de la hora prevista o acordada',
  ),
  'b1-culture:10': definition(
    'to take footwear off the feet, often before entering a home',
    'retirar el calzado que se lleva puesto, a menudo antes de entrar en una casa',
  ),
  'b1-culture:11': definition(
    'an additional portion of food served after the first one',
    'una porción adicional de comida servida después de la primera',
  ),
  'b1-culture:12': definition(
    'a courteous way of declining an invitation, request, or offer',
    'una manera amable de no aceptar una invitación, petición u ofrecimiento',
  ),
  'b1-culture:13': definition(
    'the choice favored by the person or family receiving guests',
    'la opción que prefiere la persona o familia que recibe a los invitados',
  ),
  'b1-culture:14': definition(
    'a behavior requirement for visitors that has been communicated explicitly',
    'una norma de conducta para las visitas que se ha comunicado de forma expresa',
  ),
  'b1-culture:15': definition(
    'a gentle way to ask permission before doing something',
    'una manera amable de pedir permiso antes de hacer algo',
  ),
  'b1-culture:16': definition(
    'at an approximate time close to half past seven',
    'a una hora aproximada cercana a las siete y treinta',
  ),
  'b1-culture:17': definition(
    'an invitation that may be declined and does not create an obligation',
    'una invitación que se puede rechazar y no crea ninguna obligación',
  ),
  'b1-culture:18': definition(
    'to refrain from treating an unconfirmed belief as a fact',
    'no tratar como un hecho una creencia que no se ha confirmado',
  ),

  'b1-work-meetings:01': definition(
    'the ordered list of topics and activities planned for a formal discussion',
    'la lista ordenada de temas y actividades previstos para una conversación formal',
  ),
  'b1-work-meetings:02': definition(
    'the official written record of decisions and actions from a formal discussion',
    'el registro escrito oficial de las decisiones y acciones de una conversación formal',
  ),
  'b1-work-meetings:03': definition(
    'a specific agreed task that must be completed after a discussion',
    'una tarea concreta acordada que debe completarse después de una conversación',
  ),
  'b1-work-meetings:04': definition(
    'the latest date or time by which work must be completed',
    'la fecha o la hora máxima en que un trabajo debe estar terminado',
  ),
  'b1-work-meetings:05': definition(
    'later contact or action used to check progress or continue previous work',
    'un contacto o acción posterior para comprobar avances o continuar un trabajo anterior',
  ),
  'b1-work-meetings:06': definition(
    'to make information less ambiguous and easier to understand',
    'hacer que una información sea menos ambigua y más fácil de entender',
  ),
  'b1-work-meetings:07': definition(
    'to give a task or responsibility to a particular person',
    'dar una tarea o responsabilidad a una persona determinada',
  ),
  'b1-work-meetings:08': definition(
    'general agreement reached by a group after discussion',
    'un acuerdo general alcanzado por un grupo después de debatir',
  ),
  'b1-work-meetings:09': definition(
    'the process of correcting, standardizing, or removing inaccurate records',
    'el proceso de corregir, normalizar o eliminar registros inexactos',
  ),
  'b1-work-meetings:10': definition(
    'a message or document that tells a customer about recent progress and issues',
    'un mensaje o documento que informa a un cliente sobre avances y problemas recientes',
  ),
  'b1-work-meetings:11': definition(
    'a final inspection before a product version is made available',
    'una inspección final antes de poner una versión de un producto a disposición del público',
  ),
  'b1-work-meetings:12': definition(
    'a specifically identified person who is accountable for a task or risk',
    'una persona identificada de forma concreta que responde de una tarea o un riesgo',
  ),
  'b1-work-meetings:13': definition(
    'to formally approve work and authorize it to proceed or finish',
    'aprobar formalmente un trabajo y autorizar que avance o se dé por terminado',
  ),
  'b1-work-meetings:14': definition(
    'the individual who is accountable for completing a duty or result',
    'quien responde de cumplir una obligación o conseguir un resultado',
  ),
  'b1-work-meetings:15': definition(
    'the last authorization required before an action can proceed',
    'la última autorización necesaria antes de que una acción pueda continuar',
  ),
  'b1-work-meetings:16': definition(
    'recorded in text rather than communicated only by speech',
    'registrado mediante texto y no comunicado únicamente de palabra',
  ),
  'b1-work-meetings:17': definition(
    'to formally end a group discussion after summarizing its decisions',
    'terminar formalmente una conversación en grupo después de resumir sus decisiones',
  ),
  'b1-work-meetings:18': definition(
    'no later than the specified Thursday',
    'como máximo el jueves señalado',
  ),

  'b1-reasons-arguments:01': definition(
    'a statement or assumption on which an argument is based',
    'una afirmación o suposición en la que se basa un argumento',
  ),
  'b1-reasons-arguments:02': definition(
    'a fact or explanation that justifies an action, belief, or decision',
    'un hecho o explicación que justifica una acción, creencia o decisión',
  ),
  'b1-reasons-arguments:03': definition(
    'a specific case used to illustrate or explain a general idea',
    'un caso concreto utilizado para ilustrar o explicar una idea general',
  ),
  'b1-reasons-arguments:04': definition(
    'a contrasting consideration that weakens or balances another argument',
    'una consideración contraria que debilita o equilibra otro argumento',
  ),
  'b1-reasons-arguments:05': definition(
    'a judgment reached after considering information and arguments',
    'un juicio al que se llega después de considerar información y argumentos',
  ),
  'b1-reasons-arguments:06': definition(
    'to provide facts or arguments that make an idea more convincing',
    'aportar hechos o argumentos que hacen más convincente una idea',
  ),
  'b1-reasons-arguments:07': definition(
    'to question or dispute whether an idea is valid',
    'poner en duda o discutir si una idea es válida',
  ),
  'b1-reasons-arguments:08': definition(
    'indicates that a conclusion follows from the preceding information',
    'indica que una conclusión se deriva de la información anterior',
  ),
  'b1-reasons-arguments:09': definition(
    'to keep a public place accessible for a longer period each day',
    'mantener un lugar público accesible durante más tiempo cada día',
  ),
  'b1-reasons-arguments:10': definition(
    'a scheduled period of work on Saturday or Sunday',
    'un periodo de trabajo programado para el sábado o el domingo',
  ),
  'b1-reasons-arguments:11': definition(
    'to create financial pressure by requiring more money than is comfortably available',
    'crear presión financiera al exigir más dinero del que puede gastarse con tranquilidad',
  ),
  'b1-reasons-arguments:12': definition(
    'a legitimate issue that deserves serious consideration',
    'un problema legítimo que merece ser considerado seriamente',
  ),
  'b1-reasons-arguments:13': definition(
    'a temporary test that lasts for a month and a half',
    'una prueba temporal que dura un mes y medio',
  ),
  'b1-reasons-arguments:14': definition(
    'households whose adult members have paid employment',
    'hogares cuyos miembros adultos tienen un empleo remunerado',
  ),
  'b1-reasons-arguments:15': definition(
    'records showing how many people registered their arrival and when',
    'registros que muestran cuántas personas anotaron su llegada y en qué momento',
  ),
  'b1-reasons-arguments:16': definition(
    'a small-scale controlled test with restricted scope or duration',
    'una prueba controlada a pequeña escala, con alcance o duración restringidos',
  ),
  'b1-reasons-arguments:17': definition(
    'a choice whose effects are expected to continue far into the future',
    'una elección cuyos efectos se espera que continúen durante mucho tiempo',
  ),
  'b1-reasons-arguments:18': definition(
    'to present persuasive evidence and arguments in favor of a proposal',
    'presentar datos y argumentos persuasivos a favor de una propuesta',
  ),
});
