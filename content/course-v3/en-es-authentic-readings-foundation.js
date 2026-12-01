import { EN_ES_AUTHENTIC_DETAILS } from './en-es-authentic-details.js';
import { A0_READINGS } from './a0-content.js';

function authoredReading(topicId, language, detailIndexes, opening, closing) {
  const details = EN_ES_AUTHENTIC_DETAILS[topicId]?.[language];
  if (!Array.isArray(details) || details.length !== 6) {
    throw new TypeError(`Missing authentic detail set for ${topicId}:${language}`);
  }
  return [
    opening,
    ...detailIndexes.map((index) => details[index]),
    closing,
  ].join(' ').replace(/\s+/g, ' ').trim();
}

function readingPair(topicId, language, first, second) {
  return Object.freeze([
    authoredReading(topicId, language, first.details, first.opening, first.closing),
    authoredReading(topicId, language, second.details, second.opening, second.closing),
  ]);
}

function readingQuad(topicId, language, first, second, third, fourth) {
  return Object.freeze([
    authoredReading(topicId, language, first.details, first.opening, first.closing),
    authoredReading(topicId, language, second.details, second.opening, second.closing),
    authoredReading(topicId, language, third.details, third.opening, third.closing),
    authoredReading(topicId, language, fourth.details, fourth.opening, fourth.closing),
  ]);
}

const FOUNDATION_READINGS = Object.freeze({
  'a0-sounds-script': Object.freeze({
    en: readingQuad('a0-sounds-script', 'en', {
      details: [0, 2, 4],
      opening: 'Elena is in a language class. She checks the name on her badge.',
      closing: 'The letters are now clear. The badge has the right surname: Mora.',
    }, {
      details: [1, 3, 5],
      opening: 'Correction note: the first badge has one wrong letter.',
      closing: 'Elena listens, spells the name again, and checks the new badge before she joins the class.',
    },
    {
      details: [],
      opening: 'Badge check at the community class:',
      closing: 'The new badge says Elena Mora.',
    },
    {
      details: [],
      opening: 'New class messages:',
      closing: '— Is your badge correct now? — Yes. Elena Mora, spelled slowly. — Great. See you in class.',
    }),
    es: readingQuad('a0-sounds-script', 'es', {
      details: [0, 2, 4],
      opening: 'Elena está en una clase de idiomas. Comprueba el nombre de su credencial.',
      closing: 'Las letras ya están claras. La credencial muestra el apellido correcto: Mora.',
    }, {
      details: [1, 3, 5],
      opening: 'Nota de corrección: la primera credencial tiene una letra equivocada.',
      closing: 'Elena escucha, deletrea el nombre otra vez y comprueba la nueva credencial antes de entrar en clase.',
    },
    {
      details: [],
      opening: 'Aviso de la clase:',
      closing: 'La credencial nueva dice Elena Mora.',
    },
    {
      details: [],
      opening: 'Mensajes de la clase:',
      closing: '—¿Ya está bien tu credencial? —Sí. Dice Elena Mora. —Genial. Nos vemos en clase.',
    }),
  }),
  'a0-greetings': Object.freeze({
    en: readingQuad('a0-greetings', 'en', {
      details: [0, 2, 4],
      opening: 'Amir arrives at a welcome event. He wants to greet the host and say his name.',
      closing: 'The time, greeting, and two names are clear. Amir smiles and stays for the event.',
    }, {
      details: [1, 3, 5],
      opening: 'Amir writes a short message after the welcome event.',
      closing: 'He notes the useful afternoon greeting and Maya’s name so he can greet her again next week.',
    },
    {
      details: [],
      opening: 'Notice for the welcome event: Hello! Thank you for coming.',
      closing: 'A friendly afternoon greeting opens many conversations.',
    },
    {
      details: [],
      opening: 'Messages after the event:',
      closing: '— I am Amir. Good afternoon, Maya. — Good afternoon, Amir. — Nice to meet you. Thank you. See you next week.',
    }),
    es: readingQuad('a0-greetings', 'es', {
      details: [0, 2, 4],
      opening: 'Amir llega a un encuentro de bienvenida. Quiere saludar a la anfitriona y decir su nombre.',
      closing: 'La hora, el saludo y los dos nombres quedan claros. Amir sonríe y se queda en el encuentro.',
    }, {
      details: [1, 3, 5],
      opening: 'Amir escribe un mensaje breve después del encuentro de bienvenida.',
      closing: 'Anota el saludo de la tarde y el nombre de Maya para poder saludarla otra vez la semana siguiente.',
    },
    {
      details: [],
      opening: 'Aviso del encuentro: ¡Hola! Gracias por venir.',
      closing: 'Por la tarde, un saludo amable abre la conversación.',
    },
    {
      details: [],
      opening: 'Mensajes después del encuentro:',
      closing: '—Buenas tardes, soy Amir. —Buenas tardes, Amir. —Mucho gusto. Gracias. Hasta la semana que viene.',
    }),
  }),
  'a0-survival-phrases': Object.freeze({
    en: readingQuad('a0-survival-phrases', 'en', {
      details: [0, 2, 4],
      opening: 'Noor is at a busy station. She needs the correct platform, but she is not sure about the number.',
      closing: 'She asks for repetition and checks the display. The number she needs is fourteen.',
    }, {
      details: [1, 3, 5],
      opening: 'Travel note from the information desk: listen for both digits when the station is noisy.',
      closing: 'The repeated number and the sign match. Noor can now walk to the platform without guessing.',
    },
    {
      details: [],
      opening: 'Station travel tip:',
      closing: 'When you do not understand, say, "Please repeat." Then check the display.',
    },
    {
      details: [],
      opening: 'Messages with a friend:',
      closing: '— Four or fourteen? — One four. Look at the sign. — Yes. Platform 14 is correct.',
    }),
    es: readingQuad('a0-survival-phrases', 'es', {
      details: [0, 2, 4],
      opening: 'Noor está en una estación concurrida. Necesita el andén correcto, pero no está segura del número.',
      closing: 'Pide que repitan el mensaje y comprueba la pantalla. El número que necesita es el catorce.',
    }, {
      details: [1, 3, 5],
      opening: 'Nota de viaje de la ventanilla: cuando hay ruido, conviene escuchar las dos cifras.',
      closing: 'El número repetido y el letrero coinciden. Noor ya puede ir al andén sin adivinar.',
    },
    {
      details: [],
      opening: 'Consejo de la estación:',
      closing: 'Si no entiendes, di: «Repite, por favor». Después mira la pantalla.',
    },
    {
      details: [],
      opening: 'Mensajes con una amiga:',
      closing: '—¿Cuatro o catorce? —Uno, cuatro. Mira el letrero. —Gracias. El andén 14 es correcto.',
    }),
  }),
  'a0-numbers-time': Object.freeze({
    en: readingQuad('a0-numbers-time', 'en', {
      details: [0, 2, 4],
      opening: 'Leo is at the clinic desk. He needs to check the time of his appointment.',
      closing: 'The receptionist and Leo look at the same number. The appointment is at 13:30.',
    }, {
      details: [1, 3, 5],
      opening: 'Leo adds a reminder to his phone after a number causes confusion.',
      closing: 'His card and phone now show the same time, so he knows when to return to the clinic.',
    },
    {
      details: [],
      opening: 'Clinic reminder notice:',
      closing: 'Today, the appointment is at 13:30, one thirty in the afternoon.',
    },
    {
      details: [],
      opening: 'Phone messages:',
      closing: '— Is my appointment at one thirty? — Yes, at 13:30 today. — Thank you. I saved the time.',
    }),
    es: readingQuad('a0-numbers-time', 'es', {
      details: [0, 2, 4],
      opening: 'Leo está en la recepción de la clínica. Necesita comprobar la hora de su cita.',
      closing: 'La recepcionista y Leo miran el mismo número. La cita es a las 13:30.',
    }, {
      details: [1, 3, 5],
      opening: 'Leo añade un recordatorio al teléfono después de una confusión con un número.',
      closing: 'La tarjeta y el teléfono muestran ya la misma hora, así que sabe cuándo volver a la clínica.',
    },
    {
      details: [],
      opening: 'Aviso de la clínica:',
      closing: 'Hoy, la cita es a las 13:30 de la tarde.',
    },
    {
      details: [],
      opening: 'Mensajes al teléfono:',
      closing: '—¿Mi cita es a la una y media? —Sí, a las 13:30 hoy. —Gracias. Ya guardé la hora.',
    }),
  }),
  'a0-cafe-basics': Object.freeze({
    en: readingQuad('a0-cafe-basics', 'en', {
      details: [0, 2, 4],
      opening: 'Mei reads the café menu and chooses one drink.',
      closing: 'She states the sugar choice clearly, checks the total, and holds her card near the reader.',
    }, {
      details: [1, 3, 5],
      opening: 'The server writes a corrected order ticket for Mei.',
      closing: 'The ticket lists one tea, milk, and no sugar. The cup that reaches the table matches the order.',
    },
    {
      details: [],
      opening: 'Café order note: Please order at the counter.',
      closing: 'One small tea with milk, no sugar, costs 3.20. Thank you.'
    },
    {
      details: [],
      opening: 'Short messages after the café:',
      closing: '— Was the tea right? — Yes. One tea, milk, no sugar. — Perfect. Thank you!',
    }),
    es: readingQuad('a0-cafe-basics', 'es', {
      details: [0, 2, 4],
      opening: 'Mei lee el menú de la cafetería y elige una bebida.',
      closing: 'Explica bien la opción del azúcar, comprueba el total y acerca la tarjeta al lector.',
    }, {
      details: [1, 3, 5],
      opening: 'El camarero escribe un pedido corregido para Mei.',
      closing: 'El pedido indica un té, leche y nada de azúcar. La taza que llega a la mesa coincide con lo pedido.',
    },
    {
      details: [],
      opening: 'Nota del pedido: Por favor, pida en la barra.',
      closing: 'Un té pequeño con leche y sin azúcar cuesta 3,20. Gracias.'
    },
    {
      details: [],
      opening: 'Mensajes breves tras la cafetería:',
      closing: '—¿Estuvo bien el té? —Sí. Un té, leche, sin azúcar. —Perfecto. ¡Gracias!',
    }),
  }),
  'a0-directions-help': Object.freeze({
    en: readingQuad('a0-directions-help', 'en', {
      details: [0, 2, 4],
      opening: 'Sara leaves the metro and looks for the hospital. The street is loud.',
      closing: 'She follows the line on the map from Exit B to the entrance beside it.',
    }, {
      details: [1, 3, 5],
      opening: 'Route card for Sara: do not use Exit D.',
      closing: 'The two key directions are left and second door. Sara repeats them before she starts walking.',
    },
    {
      details: [],
      opening: 'Directions to the hospital:',
      closing: 'Use Exit B, go left, and take the second door.',
    },
    {
      details: [],
      opening: 'Messages on the way:',
      closing: '— Which exit? — Exit B, then left, second door. — Thank you. I see the entrance.',
    }),
    es: readingQuad('a0-directions-help', 'es', {
      details: [0, 2, 4],
      opening: 'Sara sale del metro y busca el hospital. Hay mucho ruido en la calle.',
      closing: 'Sigue la línea del mapa desde la salida B hasta la entrada que está al lado.',
    }, {
      details: [1, 3, 5],
      opening: 'Tarjeta de ruta para Sara: no hay que usar la salida D.',
      closing: 'Las dos indicaciones clave son izquierda y segunda puerta. Sara las repite antes de empezar a caminar.',
    },
    {
      details: [],
      opening: 'Cómo llegar al hospital:',
      closing: 'Salida B, a la izquierda y la segunda puerta.',
    },
    {
      details: [],
      opening: 'Mensajes por el camino:',
      closing: '—¿Qué salida? —La B, luego izquierda, segunda puerta. —Gracias. Ya veo la entrada.',
    }),
  }),
  'a1-self-family': Object.freeze({
    en: readingQuad('a1-self-family', 'en', {
      details: [0, 2, 4],
      opening: 'At a first-day lunch, Daniel shows a colleague a family photo and explains where he comes from.',
      closing: 'The photo shows Lina, not a cousin. Daniel lives with her now, while their parents remain in Riverside. His colleague asks one more question about the town.',
    }, {
      details: [1, 3, 5],
      opening: 'Daniel sends a friendly follow-up after lunch because the family photo started a longer conversation.',
      closing: 'He writes that Lina is his older sister and that they share a home. The message also asks whether his colleague has ever visited Riverside. The clarification becomes a new point of connection.',
    },
    {
      details: [1, 3, 5],
      opening: 'Community board notice: new colleagues are invited to a first-day lunch where everyone brings a family photo and talks about their hometown.',
      closing: 'The flyer asks each participant to keep the presentation short and to prepare one question about another person’s town. Daniel pins the notice beside the kitchen calendar and writes Riverside on the sign-up sheet, because a table conversation is easier than a speech.',
    },
    {
      details: [0, 2, 4],
      opening: 'Team chat after the first-day lunch: Daniel posts the family photo for the colleagues who missed the meal, adds one line about Riverside and his sister, and waits to see who answers first.',
      closing: 'One colleague writes that she spent every summer near a town with the same name. Another asks for the photo album at Friday coffee. A third only sends a smiling face. Daniel answers each message in order, thanks the group, and promises maps of both hometowns next week. The plan feels easy because everyone answered.',
    }),
    es: readingQuad('a1-self-family', 'es', {
      details: [0, 2, 4],
      opening: 'Durante un almuerzo del primer día, Daniel enseña una foto familiar y explica de dónde viene.',
      closing: 'La foto muestra a Lina, no a una prima. Daniel vive ahora con ella, mientras sus padres siguen en Ribera. Su compañera hace otra pregunta sobre la ciudad.',
    }, {
      details: [1, 3, 5],
      opening: 'Daniel envía un mensaje amistoso después del almuerzo porque la foto familiar inició una conversación más larga.',
      closing: 'Escribe que Lina es su hermana mayor y que comparten casa. El mensaje también pregunta si su compañera ha visitado Ribera. La aclaración se convierte en un nuevo punto en común.',
    },
    {
      details: [1, 3, 5],
      opening: 'Aviso en el tablón: las personas nuevas están invitadas a un almuerzo de bienvenida donde cada una lleva una foto de familia y habla de su lugar de origen.',
      closing: 'El cartel pide presentaciones breves y una pregunta sobre el pueblo de otra persona. Daniel fija el aviso junto al calendario de la cocina y anota Ribera en la lista, porque conversar en la mesa resulta más fácil que dar un discurso.',
    },
    {
      details: [0, 2, 4],
      opening: 'Chat del equipo después del almuerzo: Daniel publica la foto de familia para quienes no pudieron venir, añade una línea sobre Ribera y su hermana, y espera a ver quién responde primero.',
      closing: 'Una compañera cuenta que pasó todos los veranos cerca de un pueblo con el mismo nombre. Otra pide el álbum de fotos para el café del viernes. Una tercera solo manda una carita sonriente. Daniel contesta cada mensaje por orden, agradece al grupo y promete mapas de los dos lugares la semana próxima. Nadie se queda con dudas y el plan queda hecho.',
    }),
  }),
  'a1-routines': Object.freeze({
    en: readingQuad('a1-routines', 'en', {
      details: [0, 2, 4],
      opening: 'Priya and her roommate compare tomorrow’s morning schedules in the kitchen.',
      closing: 'Priya will use the bathroom at 7:10 for ten minutes. Her roommate will start at 7:30. The note by the clock helps both remember the order.',
    }, {
      details: [1, 3, 5],
      opening: 'A new household plan appears on the kitchen noticeboard after both roommates need the bathroom at the same time.',
      closing: 'The plan gives each person a clear start time and leaves a short gap between them. Nobody has to rush, and both can leave the apartment when planned.',
    },
    {
      details: [1, 3, 5],
      opening: 'Noticeboard plan for a shared flat: the morning bathroom order changes from tomorrow, and both housemates sign the sheet to confirm the new times.',
      closing: 'The sheet hangs beside the kitchen clock where both can see it while making coffee. Each name has one start time and one leaving time, so nobody has to ask again in the corridor. Priya adds the 7:40 bus in red as a reminder.',
    },
    {
      details: [0, 2, 4],
      opening: 'Flat chat, Tuesday evening: Priya opens the conversation about tomorrow morning, and the roommate answers between two work emails.',
      closing: 'The roommate agrees at once and adds that a shower before 7:30 is impossible anyway. Priya offers to take her towel bag out of the bathroom the night before. They write the two times on the note, take a photo of it, and post the picture in the chat, so the plan survives even if someone loses the paper. Nobody expects an early argument.',
    }),
    es: readingQuad('a1-routines', 'es', {
      details: [0, 2, 4],
      opening: 'Priya y su compañera comparan en la cocina los horarios de la mañana siguiente.',
      closing: 'Priya usará el baño a las 7:10 durante diez minutos. Su compañera empezará a las 7:30. La nota junto al reloj ayuda a recordar el orden.',
    }, {
      details: [1, 3, 5],
      opening: 'En el tablón de la cocina aparece un nuevo plan porque las dos compañeras necesitan el baño a la misma hora.',
      closing: 'El plan asigna una hora de inicio a cada persona y deja un pequeño margen entre ambas. Nadie tiene que correr y las dos pueden salir a la hora prevista.',
    },
    {
      details: [1, 3, 5],
      opening: 'Plan en el tablón de un piso compartido: mañana cambia el orden del baño, y las dos compañeras firman la hoja para confirmar las horas nuevas.',
      closing: 'La hoja cuelga junto al reloj de la cocina, donde ambas la ven al preparar el café. Cada nombre tiene una hora de inicio y otra de salida, así que nadie tiene que volver a preguntar. Priya añade el autobús de las 7:40 en rojo.',
    },
    {
      details: [0, 2, 4],
      opening: 'Chat del piso, martes por la noche: Priya plantea el problema de mañana y su compañera responde entre dos correos del trabajo.',
      closing: 'La compañera acepta enseguida y añade que una ducha antes de las 7:30 era imposible de todos modos. Priya ofrece dejar fuera su neceser la noche anterior. Escriben las dos horas en la nota, le hacen una foto y la publican en el chat, así el plan sobrevive aunque alguien pierda el papel. Nadie quiere una discusión a las siete.',
    }),
  }),
  'a1-shopping-food': Object.freeze({
    en: readingQuad('a1-shopping-food', 'en', {
      details: [0, 2, 4],
      opening: 'Tom stops at a market stall with a dinner list and asks about the tomatoes.',
      closing: 'He checks that the price is for 750 grams, not a full bag. Then he adds two onions and repeats the amount shown on the card reader.',
    }, {
      details: [1, 3, 5],
      opening: 'The itemized receipt tells the story of Tom’s short market purchase.',
      closing: 'The first line gives the tomato weight and subtotal; the second lists two onions. The total matches the amount Tom approved, so he takes the correct ingredients home.',
    },
    {
      details: [1, 3, 5],
      opening: 'Weekend market notice: the tomato stall now shows clear prices per kilogram, and the seller weighs every order in front of the customer on Saturday mornings.',
      closing: 'Shoppers are asked to check the weight and the subtotal on the small screen before paying. Tom, a regular customer, says the new card reader also shows the total twice, so dinner shopping feels simple at last.',
    },
    {
      details: [0, 2, 4],
      opening: 'Market group chat, Saturday morning: Tom asks about tonight’s dinner ingredients, and the seller answers between two customers.',
      closing: 'She confirms that 750 grams is enough pasta sauce for four people and promises to keep the ripest tomatoes aside. Tom sends the recipe photo, and she replies that the onions in the second basket are sweeter. After the purchase, Tom posts a picture of the receipt with the weight and subtotal, thanks her for weighing everything twice, and adds that the card reader total matched the screen. The seller answers with a smiling face and saves the order for next Saturday.',
    }),
    es: readingQuad('a1-shopping-food', 'es', {
      details: [0, 2, 4],
      opening: 'Tom se detiene en un puesto del mercado con una lista para la cena y pregunta por los tomates.',
      closing: 'Comprueba que el precio corresponde a 750 gramos, no a una bolsa entera. Después añade dos cebollas y repite la cantidad del lector de tarjetas.',
    }, {
      details: [1, 3, 5],
      opening: 'El recibo detallado cuenta la breve compra de Tom en el mercado.',
      closing: 'La primera línea muestra el peso y el subtotal de los tomates; la segunda incluye dos cebollas. El total coincide con la cantidad aprobada y Tom se lleva los ingredientes correctos.',
    },
    {
      details: [1, 3, 5],
      opening: 'Aviso del mercado de fin de semana: el puesto de tomates muestra precios claros por kilo, y la vendedora pesa cada pedido delante del cliente los sábados por la mañana.',
      closing: 'Se pide a los clientes comprobar el peso y el subtotal en la pantallita antes de pagar. Tom, un cliente habitual, dice que el nuevo lector de tarjeta también muestra el total dos veces, así que comprar para la cena por fin resulta sencillo.',
    },
    {
      details: [0, 2, 4],
      opening: 'Chat del mercado, sábado por la mañana: Tom pregunta por los ingredientes de la cena y la vendedora responde entre dos clientes.',
      closing: 'Ella confirma que 750 gramos bastan para una salsa y promete apartar los tomates más maduros. Tom envía la foto de la receta, y ella contesta que las cebollas de la segunda cesta son más dulces. Después, Tom publica la foto del recibo con el peso y el subtotal y comprueba que el total del lector coincidía con la pantalla. La vendedora responde con una carita y apunta el pedido para el sábado siguiente.',
    }),
  }),
  'a1-travel-basics': Object.freeze({
    en: readingQuad('a1-travel-basics', 'en', {
      details: [0, 2, 4],
      opening: 'Lucía contacts her hotel from the station when she sees a delay on the train board.',
      closing: 'The room does not change. Only the arrival time moves to 19:30. Before ending the call, Lucía writes down the north exit and the hotel’s position.',
    }, {
      details: [1, 3, 5],
      opening: 'Updated reservation: Lucía will arrive later than the time in her first confirmation.',
      closing: 'The booking agent keeps the same room and adds the new check-in time. Lucía saves the message beside her train ticket and repeats the walking route from the station.',
    },
    {
      details: [1, 3, 5],
      opening: 'Station hotel notice for delayed travelers: if your train arrives later than planned, the reception desk can move your check-in time on the same day without changing the room.',
      closing: 'The notice asks guests to call from the station, to repeat the new time once, and to keep the updated confirmation beside the ticket. Lucía follows the three steps and walks out through the north exit.',
    },
    {
      details: [0, 2, 4],
      opening: 'Message thread with the hotel: Lucía writes from the platform as soon as the delay appears on the board, and the booking agent replies within a minute.',
      closing: 'The agent sends the new confirmation at 19:30 and repeats that the same room is waiting. He adds two lines about walking: north exit, cross the square, second building. Lucía answers with a short thank-you, saves both messages, and checks that the hotel opposite the station is really as close as it looks on the map. The last message arrives before her train leaves.',
    }),
    es: readingQuad('a1-travel-basics', 'es', {
      details: [0, 2, 4],
      opening: 'Lucía contacta con el hotel desde la estación al ver un retraso en el panel de trenes.',
      closing: 'La habitación no cambia. Solo pasan la llegada a las 19:30. Antes de terminar la llamada, Lucía anota la salida norte y la ubicación del hotel.',
    }, {
      details: [1, 3, 5],
      opening: 'Reserva actualizada: Lucía llegará más tarde que la hora de su primera confirmación.',
      closing: 'El agente mantiene la misma habitación y añade la nueva hora de entrada. Lucía guarda el mensaje junto al billete y repite la ruta a pie desde la estación.',
    },
    {
      details: [1, 3, 5],
      opening: 'Aviso del hotel de la estación para viajeros con retraso: si el tren llega más tarde de lo previsto, recepción puede mover la hora de entrada el mismo día sin cambiar la habitación.',
      closing: 'El aviso pide llamar desde la estación, repetir una vez la hora nueva y guardar la confirmación al lado del billete. Lucía sigue los tres pasos y sale por la salida norte.',
    },
    {
      details: [0, 2, 4],
      opening: 'Hilo de mensajes con el hotel: Lucía escribe desde el andén en cuanto ve el retraso en el panel, y el agente contesta en un minuto.',
      closing: 'El agente envía la confirmación nueva a las 19:30 y repite que la misma habitación sigue reservada. Añade dos líneas sobre el camino: salida norte, cruzar la plaza, segundo edificio. Lucía agradece el mensaje, guarda los dos y comprueba en el mapa que el hotel está realmente enfrente. El último mensaje llega antes de salir el tren.',
    }),
  }),
  'a1-city-home': Object.freeze({
    en: readingQuad('a1-city-home', 'en', {
      details: [0, 2, 4],
      opening: 'Omar describes his new neighborhood to a friend and asks his neighbor about one missing service.',
      closing: 'He must pass the park, continue to the library, and turn right. The blue building is the final landmark, and the pharmacy is beside it.',
    }, {
      details: [1, 3, 5],
      opening: 'Omar adds a pharmacy route to the small map he keeps by his apartment door.',
      closing: 'His first idea placed it beside the bank, but the neighbor’s landmarks are more useful. The marked route begins at the bakery, crosses the park, and ends behind the library.',
    },
    {
      details: [1, 3, 5],
      opening: 'New residents’ notice from the neighborhood association: a hand-drawn map of local services hangs in the stairwell, and everyone is welcome to add a landmark that is missing.',
      closing: 'The pharmacy, the bakery, and the small park are already marked in blue ink. Omar copies the route behind the library onto his own map by the apartment door and thanks the neighbor who drew it so clearly.',
    },
    {
      details: [0, 2, 4],
      opening: 'Neighborhood app thread: Omar asks where the nearest pharmacy is, and two neighbors reply before he finishes carrying the shopping upstairs.',
      closing: 'The first reply says the bank corner is wrong and that the pharmacy hides behind the library. The second sends a photo of the blue building with an arrow. Omar thanks both, repeats the route back to them in one line, and walks down past the park to test it. Ten minutes later he posts a picture of the pharmacy door, and the neighbor with the map adds three clapping hands.',
    }),
    es: readingQuad('a1-city-home', 'es', {
      details: [0, 2, 4],
      opening: 'Omar describe su barrio nuevo a un amigo y pregunta a su vecina por un servicio que no encuentra.',
      closing: 'Debe pasar por el parque, seguir hasta la biblioteca y girar a la derecha. El edificio azul es la última referencia y la farmacia está al lado.',
    }, {
      details: [1, 3, 5],
      opening: 'Omar añade la ruta de la farmacia al pequeño mapa que guarda junto a la puerta de su piso.',
      closing: 'Primero pensaba que estaba junto al banco, pero las referencias de la vecina son más útiles. La ruta marcada empieza en la panadería, cruza el parque y termina detrás de la biblioteca.',
    },
    {
      details: [1, 3, 5],
      opening: 'Aviso para vecinos nuevos de la asociación del barrio: en la escalera cuelga un mapa dibujado a mano con los servicios cercanos, y cada persona puede añadir el punto de referencia que falte.',
      closing: 'La farmacia, la panadería y el parque pequeño ya están marcados con tinta azul. Omar copia la ruta de detrás de la biblioteca en su propio mapa junto a la puerta y agradece a la vecina que lo dibujó con tanta claridad.',
    },
    {
      details: [0, 2, 4],
      opening: 'Hilo en la aplicación del barrio: Omar pregunta dónde está la farmacia más cercana y dos vecinos contestan antes de que termine de subir la compra.',
      closing: 'La primera respuesta aclara que la esquina del banco confunde: la farmacia está detrás de la biblioteca. La segunda manda una foto del edificio azul con una flecha. Omar da las gracias a los dos, repite la ruta en una línea y baja a probarla pasando el parque. Luego publica la puerta de la farmacia, y la vecina del mapa responde con una carita.',
    }),
  }),
  'a1-simple-plans': Object.freeze({
    en: readingQuad('a1-simple-plans', 'en', {
      details: [0, 2, 4],
      opening: 'Three friends use their group chat to choose a weekend plan.',
      closing: 'Sunday at eleven works for everyone. Because rain is possible, they choose a table inside the library café instead of the original outdoor walk. Nina checks the café opening time before the whole group confirms the change.',
    }, {
      details: [1, 3, 5],
      opening: 'Pinned plan for the group: the Saturday walk is cancelled.',
      closing: 'The new meeting is on Sunday at 11:00 in the library café. Nina pins both details so nobody has to search through the older messages.',
    },
    {
      details: [1, 3, 5],
      opening: 'Library café board: rainy-weekend plan. When the walk is cancelled, the big table by the window stays reserved for anyone who still wants to meet.',
      closing: 'Groups of three or more are asked to write a name and an hour on the card by the till. Nina’s card already says Sunday at eleven, and the opening time is pinned beside it.',
    },
    {
      details: [0, 2, 4],
      opening: 'Group chat, Thursday evening: Nina starts the weekend thread with a walking suggestion, and the replies come fast from the other two friends.',
      closing: 'The first friend explains that Saturday is her only working day this month. The second checks the forecast and sends a cloud with rain. Nina offers the library café as a covered plan, and both friends answer within the same minute that Sunday at eleven works. She pins the new time and place, asks the café about the big table, and reports back that it is free. The thread closes with three thumbs-up and a reminder to bring umbrellas anyway.',
    }),
    es: readingQuad('a1-simple-plans', 'es', {
      details: [0, 2, 4],
      opening: 'Tres amistades usan el chat de grupo para elegir un plan de fin de semana.',
      closing: 'El domingo a las once les viene bien. Como puede llover, eligen una mesa dentro de la cafetería de la biblioteca en lugar del paseo. Nina comprueba la hora de apertura antes de confirmar el cambio.',
    }, {
      details: [1, 3, 5],
      opening: 'Plan fijado para el grupo: el paseo del sábado queda cancelado.',
      closing: 'La nueva cita es el domingo a las 11:00 en la cafetería de la biblioteca. Nina fija los dos datos para que nadie tenga que buscar entre los mensajes anteriores.',
    },
    {
      details: [1, 3, 5],
      opening: 'Tablón de la cafetería de la biblioteca: plan para un fin de semana de lluvia. Si se cancela el paseo, la mesa grande de la ventana queda reservada para quien quiera verse igualmente.',
      closing: 'Se pide a los grupos de tres o más escribir un nombre y una hora en la tarjeta de la caja. La tarjeta de Nina ya dice domingo a las once, junto a la hora de apertura fijada en la pared.',
    },
    {
      details: [0, 2, 4],
      opening: 'Chat de grupo, jueves por la noche: Nina abre el hilo del fin de semana con una propuesta de paseo, y las otras dos responden enseguida.',
      closing: 'La primera explica que el sábado es su único día de trabajo este mes. La segunda mira el cielo y manda una nube con lluvia. Nina propone la cafetería de la biblioteca como plan cubierto, y las dos contestan en el mismo minuto que el domingo a las once les viene bien. Ella fija la hora y el lugar en el chat. El hilo termina con tres pulgares arriba y un recordatorio para llevar paraguas.',
    }),
  }),
  'a2-errands-services': Object.freeze({
    en: readingQuad('a2-errands-services', 'en', {
      details: [0, 2, 4],
      opening: 'Mateo reaches the post-office counter with a sealed parcel, a partly completed form, and a collection request.',
      closing: 'He reads the address aloud and notices that the apartment number belongs on the second line. After adding it, he chooses tracked delivery and copies the tracking number into his phone. The clerk explains that a driver will arrive on Wednesday afternoon. Mateo repeats the two-hour collection window and checks that someone will be home. Before paying, he compares the form, the parcel label, and the collection receipt. All three now show the same complete address.',
    }, {
      details: [1, 3, 5],
      opening: 'Collection confirmation for Mateo: the parcel can leave only after every address field and service choice has been checked.',
      closing: 'The correction is small but important because another apartment in the building has the same street address. Mateo selects tracking so he can follow the parcel after collection. The clerk prints one label for the box and one reference for Mateo. Together they compare the destination, weight, and Wednesday time window. Mateo then signs the form and places the receipt beside the door as a reminder. The package is ready for the driver, with no missing line left to guess.',
    },
    {
      details: [1, 3, 5],
      opening: 'From the neighborhood newsletter: the main post office has moved its collection desk to the left side of the hall, and staff now ask every sender to complete all address lines, choose a delivery service, and read the collection times before joining the queue.',
      closing: 'A clerk we spoke to says most Wednesday delays start with a missing apartment number, not with the courier route, and that tracked delivery gives the office a second way to reach the sender when a form is unclear. Mateo’s parcel, sent last week, left on time once the second address line was completed, the tracking option was selected, and the two-hour Wednesday window was confirmed at the counter with the label, the receipt, and the form side by side.',
    },
    {
      details: [0, 2, 4],
      opening: 'Text thread after the post office: Mateo updates his sister from the bus stop, sending short lines while the driver loads the last parcels, and the answers arrive almost as fast as he can type them.',
      closing: 'He sends the tracking number first and the Wednesday window second, so she can warn the neighbor in 4B without checking anything herself. She replies that the doorbell works, that she works from home that afternoon, and that the dog will probably bark anyway. Mateo asks for one more favor: a photo of the label when the driver comes, because the office said the reference matters more than the name on the box. Her answer, a thumbs-up and a camera icon, lands before his bus moves. He reads the exchange once more, saves the tracking link, and checks the bus timetable one last time. Two stops later she replies to say the neighbor has already put a chair by the door, and he smiles at the screen.',
    }),
    es: readingQuad('a2-errands-services', 'es', {
      details: [0, 2, 4],
      opening: 'Mateo llega a la ventanilla de correos con un paquete cerrado, un formulario incompleto y una solicitud de recogida.',
      closing: 'Lee la dirección en voz alta y observa que el número del piso va en la segunda línea. Después de añadirlo, elige el envío con seguimiento y copia el número en el teléfono. La empleada explica que el vehículo pasará el miércoles por la tarde. Mateo repite la franja de dos horas y comprueba que habrá alguien en casa. Antes de pagar, compara el formulario, la etiqueta y el recibo de recogida. Los tres documentos muestran ya la misma dirección completa.',
    }, {
      details: [1, 3, 5],
      opening: 'Confirmación de recogida para Mateo: el paquete solo puede salir después de comprobar todos los datos y el servicio elegido.',
      closing: 'La corrección es pequeña pero importante porque otro piso del edificio comparte la misma dirección. Mateo elige seguimiento para consultar el trayecto tras la recogida. La empleada imprime una etiqueta para la caja y una referencia para él. Juntos comparan el destino, el peso y la franja del miércoles. Mateo firma el formulario y deja el recibo junto a la puerta como recordatorio. El paquete queda listo para el vehículo, sin ninguna línea que haya que adivinar.',
    },
    {
      details: [1, 3, 5],
      opening: 'Del boletín del barrio: la oficina de correos ha trasladado el mostrador de recogidas al lado izquierdo del vestíbulo, y el personal pide ahora completar todas las líneas de la dirección, elegir el servicio de envío y leer las horas de recogida antes de formar la cola.',
      closing: 'Una empleada explica que muchos retrasos de los miércoles empiezan con un número de piso que falta, no con la ruta del reparto, y que el envío con seguimiento da a la oficina otra forma de contactar con el remitente cuando el formulario no se entiende. El paquete de Mateo salió a tiempo tras completar la segunda línea, elegir el seguimiento y confirmar en ventanilla la franja de dos horas con la etiqueta, el recibo y el formulario a la vista.',
    },
    {
      details: [0, 2, 4],
      opening: 'Hilo de mensajes tras correos: Mateo cuenta novedades a su hermana desde la parada del autobús, con líneas cortas, mientras el conductor carga los paquetes.',
      closing: 'Manda primero el número de seguimiento y después la franja del miércoles, para que ella avise a la vecina del 4B sin comprobar nada. Ella contesta que el timbre funciona, que ese miércoles trabaja desde casa y que el perro ladrará de todos modos. Mateo pide un favor más: una foto de la etiqueta cuando llegue el reparto, porque en la oficina le dijeron que la referencia importa más que el nombre de la caja. Su respuesta, un pulgar arriba y una cámara, llega antes de que arranque el autobús. Él vuelve a leer el intercambio, guarda el enlace de seguimiento y repasa el horario del bus una última vez. Dos paradas después ella escribe que la vecina ya ha puesto una silla junto a la puerta, y él sonríe ante la pantalla.',
    }),
  }),
  'a2-work-school-basics': Object.freeze({
    en: readingQuad('a2-work-school-basics', 'en', {
      details: [0, 2, 4],
      opening: 'Aisha prepares for an evening-course meeting by listing what she can realistically finish before each deadline.',
      closing: 'She shows the instructor the nearly finished slides and the research still needed for the report. Instead of asking for an open extension, she proposes a sequence: submit an outline first, present with the group, and deliver the complete report two days later. The instructor checks that the group presentation will not depend on unfinished sections. They also add a short Monday meeting to identify problems early. Aisha leaves with three concrete commitments rather than two conflicting deadlines.',
    }, {
      details: [1, 3, 5],
      opening: 'Subject: confirmed schedule for the report and group presentation. Aisha writes this message immediately after speaking with her instructor.',
      closing: 'Her email separates the tasks so nobody confuses the revised dates. On Monday she will bring questions to the check-in. On Tuesday she will submit the outline and join the group presentation with completed slides. On Thursday she will upload the full report. She explains that this order protects the shared presentation while giving the individual report enough time. The instructor replies with a brief confirmation, and Aisha adds every date to the course calendar.',
    },
    {
      details: [1, 3, 5],
      opening: 'Course newsletter: the evening program office explains how to renegotiate a deadline before it becomes a problem. The example below comes from this term’s report and presentation week, when several students discovered that two major assignments landed on the same Tuesday.',
      closing: 'The office recommends three moves: name the overlap early, propose an order instead of an open extension, and put every agreed date in writing where the whole group can see it. The column stresses that a realistic sequence protects shared work better than a heroic all-nighter. Students who followed the three moves last term, like Aisha in the Tuesday group, kept the group presentation and the individual report on track, and the instructor kept a clean record of who owed what and when.',
    },
    {
      details: [0, 2, 4],
      opening: 'Message thread with the instructor, sent from the course office just after the meeting: Aisha confirms the revised plan in three short messages and waits for a reply before closing her laptop for the night.',
      closing: 'The first message covers Monday’s check-in and her questions about sources. The second promises the outline and the finished group slides on Tuesday, in the order the instructor asked for them. The third sets Thursday for the complete report and names the two chapters she still needs to research. The instructor answers with one line of approval and a calendar invitation, and Aisha replies that the three dates are now visible to the whole group, so nobody will plan the presentation around a report that is not due yet. Before bed she checks the shared calendar once, sees Monday, Tuesday, and Thursday in a calm row, and turns the screen off with no alarm set.',
    }),
    es: readingQuad('a2-work-school-basics', 'es', {
      details: [0, 2, 4],
      opening: 'Aisha prepara una reunión del curso nocturno con una lista realista de lo que puede terminar antes de cada fecha.',
      closing: 'Enseña al profesor las diapositivas casi terminadas y la investigación pendiente del informe. En vez de pedir una prórroga abierta, propone una secuencia: entregar primero un esquema, presentar con el grupo y enviar el informe completo dos días después. El profesor comprueba que la presentación no dependa de apartados inacabados. También añaden una reunión breve el lunes para detectar problemas a tiempo. Aisha sale con tres compromisos concretos, no con dos plazos incompatibles.',
    }, {
      details: [1, 3, 5],
      opening: 'Asunto: calendario confirmado para el informe y la presentación grupal. Aisha escribe el mensaje justo después de hablar con su profesor.',
      closing: 'El correo separa las tareas para que nadie confunda las fechas revisadas. El lunes llevará sus preguntas a la reunión. El martes entregará el esquema y participará en la presentación con las diapositivas completas. El jueves subirá el informe final. Explica que este orden protege el trabajo compartido y deja tiempo suficiente para el informe individual. El profesor responde con una confirmación breve y Aisha añade cada fecha al calendario del curso.',
    },
    {
      details: [1, 3, 5],
      opening: 'Boletín del curso: la oficina del programa nocturno explica cómo renegociar una fecha límite antes de que se convierta en un problema. El ejemplo viene de la semana de entregas actual, cuando varias personas descubrieron que dos trabajos importantes caían el mismo martes.',
      closing: 'La oficina recomienda tres pasos: nombrar pronto el choque de fechas, proponer un orden en vez de una prórroga abierta y dejar por escrito cada fecha acordada donde todo el grupo pueda verla. La columna subraya que una secuencia realista protege el trabajo compartido mejor que una noche de heroísmo. Quienes siguieron los tres pasos el cuatrimestre pasado, como Aisha, mantuvieron a flote la presentación compartida y el informe, y el profesor quedó con un registro limpio de quién debía qué y cuándo.',
    },
    {
      details: [0, 2, 4],
      opening: 'Hilo de mensajes con el profesor, enviado desde la oficina del curso justo después de la reunión: Aisha confirma el plan revisado en tres mensajes breves y espera la respuesta antes de cerrar el portátil.',
      closing: 'El primer mensaje trata de la revisión del lunes y de sus preguntas sobre las fuentes. El segundo promete el esquema y las diapositivas del grupo el martes, en el orden que pidió el profesor. El tercero fija el jueves para el informe completo y nombra los dos capítulos que aún le faltan por investigar. El profesor responde con una línea de aprobación y una invitación al calendario, y Aisha contesta que el grupo ya ve las tres fechas, así que nadie organizará la presentación alrededor de un informe que aún no vence. Antes de dormir comprueba el calendario compartido, ve lunes, martes y jueves en una fila tranquila y apaga la pantalla sin poner ninguna alarma.',
    }),
  }),
  'a2-health': Object.freeze({
    en: readingQuad('a2-health', 'en', {
      details: [0, 2, 4],
      opening: 'At a community clinic, Ben gives the nurse a short history before they discuss what should happen next.',
      closing: 'The nurse asks when the fever began, whether Ben can drink normally, and whether breathing is difficult. Ben says the symptoms are mild, but he wants the allergy to be visible before anyone recommends medicine. She reads the drug name back to him and marks it prominently in the visit record. Because the common treatment may be unsafe for him, she does not guess at an alternative. She arranges a clinician review and explains which urgent changes would require immediate help.',
    }, {
      details: [1, 3, 5],
      opening: 'Visit summary for Ben: this note records the safety information and the agreed follow-up, not a diagnosis.',
      closing: 'The record lists the sore throat, mild fever, start date, and previous rash. It also states that no routine antibiotic advice was given at the first conversation. A clinician will review the symptoms and the allergy together. Until then, Ben knows how to contact the clinic and which warning signs should not wait. He checks the telephone number before leaving and keeps the visit summary on his phone. The next step is clear without minimizing the allergy or promising a treatment.',
    },
    {
      details: [1, 3, 5],
      opening: 'Community clinic newsletter: this month the nursing team explains what a first visit for a sore throat should include, and why old medical records matter as much as new symptoms. The column answers a question the desk hears every week about what to bring and what to expect.',
      closing: 'The team reminds readers to bring a list of past reactions to medicines, to say when the symptoms began, and to ask for the plan in writing before leaving. Ben’s visit appears in the column as a quiet example: one allergy, recorded clearly and early in the notes, changed the plan before any prescription was discussed, and a follow-up review was arranged the same morning without any drama. The column closes with the clinic’s telephone hours.',
    },
    {
      details: [0, 2, 4],
      opening: 'Message thread between Ben and the clinic’s front desk, the evening after the visit: the questions are short, the answers are shorter, and nothing in the exchange replaces the printed note he carries home.',
      closing: 'Ben asks which signs should move the appointment forward, and the desk repeats the three urgent ones from the printed note: trouble breathing, a fever that climbs fast, or no liquids for a day. He confirms he can drink, that the throat feels the same, and that he sleeps a little better than yesterday. The desk tells him that the clinician’s review stays on Friday and that the allergy note is visible to every clinician who opens his record. The last message gives him a direct number and a reminder to carry the allergy card in his wallet. He saves both, sets no alarm, and turns off the screen with the plan unchanged for the night.',
    }),
    es: readingQuad('a2-health', 'es', {
      details: [0, 2, 4],
      opening: 'En un centro de salud comunitario, Ben explica brevemente sus antecedentes antes de hablar del siguiente paso con la enfermera.',
      closing: 'La enfermera pregunta cuándo empezó la fiebre, si puede beber con normalidad y si tiene dificultad para respirar. Ben dice que los síntomas son leves, pero quiere que la alergia aparezca antes de recomendar cualquier medicamento. Ella repite el nombre del fármaco y lo destaca en la nota. Como el tratamiento habitual podría ser peligroso, no improvisa una alternativa. Organiza una revisión médica y explica qué cambios urgentes exigirían ayuda inmediata.',
    }, {
      details: [1, 3, 5],
      opening: 'Resumen de la consulta de Ben: esta nota registra la información de seguridad y el seguimiento acordado, no un diagnóstico.',
      closing: 'El historial incluye el dolor de garganta, la fiebre leve, la fecha de inicio y la erupción anterior. También indica que no se recomendó el antibiótico habitual en la primera conversación. Un profesional revisará juntos los síntomas y la alergia. Mientras tanto, Ben sabe cómo contactar con el centro y qué señales no deben esperar. Comprueba el teléfono antes de salir y guarda el resumen en el móvil. El siguiente paso queda claro sin quitar importancia a la alergia ni prometer un tratamiento.',
    },
    {
      details: [1, 3, 5],
      opening: 'Boletín del centro de salud: este mes el equipo de enfermería explica qué debe incluir una primera visita por dolor de garganta, por qué los antecedentes pesan tanto como los síntomas nuevos y qué conviene llevar anotado antes de entrar.',
      closing: 'El equipo recuerda llevar una lista de reacciones anteriores a medicamentos, decir cuándo empezaron los síntomas y pedir el plan por escrito antes de salir. La visita de Ben aparece en la columna como un ejemplo discreto: una alergia anotada con claridad y a tiempo cambió el plan antes de hablar de cualquier receta, y esa misma mañana quedó organizada una revisión médica de seguimiento. La columna termina con el horario de teléfono del centro.',
    },
    {
      details: [0, 2, 4],
      opening: 'Hilo de mensajes entre Ben y la recepción del centro, la noche después de la consulta: las preguntas son breves, las respuestas más cortas, y nada del intercambio sustituye a la nota impresa que él lleva a casa.',
      closing: 'Ben pregunta qué señales adelantarían la cita, y la recepción repite las tres urgentes de la nota impresa: dificultad para respirar, una fiebre que sube rápido o un día sin beber. Él confirma que puede beber, que la garganta sigue igual y que duerme un poco mejor que ayer. La recepción le indica que la revisión médica sigue el viernes y que la nota de alergia la ve cualquier profesional que abra su historial. El último mensaje le da un número directo y le recuerda llevar la tarjeta de alergia en la cartera. Guarda los dos mensajes, no pone ninguna alarma y apaga la pantalla con el plan sin cambios esa noche.',
    }),
  }),
  'a2-travel-problems': Object.freeze({
    en: readingQuad('a2-travel-problems', 'en', {
      details: [0, 2, 4],
      opening: 'Sofía arrives at the airport help desk with a missed-connection notice and no suitcase at the baggage belt.',
      closing: 'She first separates the two problems so neither is forgotten. The agent finds a seat on the 16:40 flight and explains how to reach Terminal C. Then Sofía gives the bag-tag number, a description of the suitcase, and the address where it can be delivered. She writes the claim reference beside the new boarding time. Before leaving the desk, she repeats the terminal, gate-check time, and baggage telephone number. The new journey and the missing-bag report are both documented.',
    }, {
      details: [1, 3, 5],
      opening: 'Airport disruption record: this follow-up combines Sofía’s replacement itinerary with the separate report for her checked bag.',
      closing: 'The old tag explains why the bag may continue toward the original destination, but the written claim gives staff a new delivery contact. The replacement flight is in a different terminal, so Sofía uses the airport shuttle instead of returning to the first gate. She sets two reminders: one for boarding and one to check the bag status later. The agent circles the claim reference and terminal letter on the page. Sofía can now continue her trip while the baggage team traces the suitcase.',
    },
    {
      details: [1, 3, 5],
      opening: 'Airport newsletter: the passenger help desk explains how it handles a two-problem evening, when a missed connection and a missing suitcase arrive on the same belt of bad luck, and why the order of the two conversations matters so much that evening.',
      closing: 'The advice is to separate the two issues at the counter, to solve the journey first and the baggage second, and to leave with both a boarding time and a written claim reference. The column also warns against mixing the two files, because a bag search cannot start until a delivery address exists. Sofía’s case from last Tuesday shows the method working exactly as the desk describes it, step by step, down to the claim reference written beside the new boarding time.',
    },
    {
      details: [0, 2, 4],
      opening: 'Text thread on the shuttle bus between terminals: Sofía messages her host about the new terminal and the evening plan while the driver announces the next stop over the speaker.',
      closing: 'She sends the boarding time first, then the claim reference for the suitcase, so nothing depends on her memory later that night. The host replies that dinner can wait, asks whether the bag address needs anyone at home, and offers to print the claim email so the paper copy travels in hand luggage. Sofía answers that the airline will call first and that the reference is the number that matters. Between two stops she also writes the gate and the terminal letter, because the announcement system here announces only half the words. Her last message, sent as the shuttle slows down, promises an update after boarding and a photo of the new wing tomorrow morning. Then comes a single line: go and fly, we handle the rest.',
    }),
    es: readingQuad('a2-travel-problems', 'es', {
      details: [0, 2, 4],
      opening: 'Sofía llega al mostrador de ayuda con un aviso de conexión perdida y sin su maleta en la cinta de equipajes.',
      closing: 'Primero separa los dos problemas para que ninguno quede olvidado. El agente encuentra una plaza en el vuelo de las 16:40 y explica cómo llegar a la terminal C. Después Sofía da el número de la etiqueta, describe la maleta y facilita una dirección de entrega. Anota la referencia junto a la nueva hora de embarque. Antes de irse, repite la terminal, la hora límite y el teléfono de equipajes. El nuevo viaje y la reclamación quedan documentados.',
    }, {
      details: [1, 3, 5],
      opening: 'Registro de la incidencia: este seguimiento reúne el itinerario alternativo de Sofía y el informe separado de la maleta facturada.',
      closing: 'La etiqueta anterior explica por qué la maleta puede seguir hacia el destino original, pero la reclamación contiene un contacto nuevo. Como el vuelo alternativo sale de otra terminal, Sofía usa el transporte interno en vez de volver a la primera puerta. Programa dos avisos: uno para embarcar y otro para consultar el equipaje. El agente rodea la referencia y la letra de la terminal. Sofía puede continuar el viaje mientras el equipo localiza la maleta.',
    },
    {
      details: [1, 3, 5],
      opening: 'Boletín del aeropuerto: el mostrador de ayuda al pasajero explica cómo responde cuando una noche trae dos problemas a la vez, una conexión perdida y una maleta que no aparece en la cinta, y por qué el orden de las dos conversaciones importa tanto.',
      closing: 'El consejo es separar los dos asuntos en el mostrador, resolver primero el viaje y después el equipaje, y salir con una hora de embarque y una referencia de reclamación por escrito. La columna también avisa de que no conviene mezclar los dos expedientes, porque la búsqueda de una maleta no empieza hasta que existe una dirección de entrega. El caso de Sofía del martes muestra el método funcionando tal como lo describe el mostrador, hasta la referencia anotada junto a la nueva hora de embarque.',
    },
    {
      details: [0, 2, 4],
      opening: 'Hilo de mensajes en el transporte interno entre terminales: Sofía escribe a su anfitriona sobre la terminal nueva y el plan de la noche mientras el conductor anuncia la siguiente parada.',
      closing: 'Manda primero la hora de embarque y después la referencia de la maleta, para que nada dependa de su memoria más tarde. La anfitriona responde que la cena puede esperar, pregunta si la entrega necesita a alguien en casa y se ofrece a imprimir el correo de la reclamación. Sofía contesta que la aerolínea llamará primero y que la referencia es el número que importa. Entre dos paradas anota también la puerta y la letra de la terminal, porque el sistema de megafonía de aquí solo anuncia la mitad de las palabras. Su último mensaje, cuando el vehículo frena, promete noticias tras embarcar y una foto del ala nueva por la mañana. Luego llega una sola línea: vuela tranquila, de lo demás nos ocupamos nosotros.',
    }),
  }),
  'a2-past-stories': Object.freeze({
    en: readingQuad('a2-past-stories', 'en', {
      details: [0, 2, 4],
      opening: 'At dinner, Hugo tells his cousins how a simple Friday journey became a chain of unexpected changes.',
      closing: 'He begins with the original bus plan, then moves to the cancellation and the dead phone. The shopkeeper’s help becomes the turning point because it gives him both power and a new route. Hugo makes clear that he did not reach the coast by the transport he first chose. He took a local train and arrived that evening. By keeping the events in order, he turns a confusing day into a story with a problem, help, a decision, and a clear ending.',
    }, {
      details: [1, 3, 5],
      opening: 'Hugo later writes a travel diary entry that focuses less on the route and more on how his reaction changed.',
      closing: 'At first, the cancellation felt like the end of the trip. Losing the phone battery made the situation worse because he could not check another timetable. After a shopkeeper offered a charger, Hugo stopped panicking and compared options. The train was slower than his original bus but still reached the coast the same day. He called his cousins on arrival and explained the sequence using first, then, after that, and finally. Those markers help the reader follow both the events and his changing attitude.',
    },
    {
      details: [1, 3, 5],
      opening: 'Neighborhood newsletter: this month’s storytelling column prints a journey that went wrong in two ways on the same morning, and the teller’s own trick for keeping the order straight when the story is told out loud.',
      closing: 'Hugo sent the column his Friday story after his cousins asked him to repeat it twice at the same dinner, once for the plot and once for the ending. The editors kept his time markers in the margins, because the problem, the help, and the ending read clearly only in that order, and they added one line inviting readers to try the same method on their own travel disasters. The column closes with a question for next month: which journey taught you the most?',
    },
    {
      details: [0, 2, 4],
      opening: 'Family message thread, Sunday afternoon: the cousins who missed the dinner ask Hugo for the story in writing, and his messages arrive one by one, each a little longer than the last.',
      closing: 'First comes the cancelled bus, then the dead phone, and then the shopkeeper with the charger and the train idea. One cousin interrupts to ask whether he panicked, and Hugo answers honestly that the first hour was the worst and that the timetable board made everything look final. Another asks what he would change now, and he writes back that he would carry a paper copy of the timetable with the phone. His final message lands at the coast, on time that evening, adds that the local train was slower but arrived anyway, and closes with a promise: next year he will carry a spare battery and tell the story at the table in person.',
    }),
    es: readingQuad('a2-past-stories', 'es', {
      details: [0, 2, 4],
      opening: 'Durante la cena, Hugo cuenta a sus primos cómo un viaje sencillo del viernes se convirtió en una cadena de cambios inesperados.',
      closing: 'Empieza con el plan del autobús y después pasa a la cancelación y al teléfono sin batería. La ayuda de la comerciante es el punto de cambio porque le ofrece energía y una ruta nueva. Hugo aclara que no llegó a la costa en el transporte previsto. Tomó un tren local y llegó esa misma tarde. Al mantener el orden, convierte un día confuso en una historia con problema, ayuda, decisión y final claro.',
    }, {
      details: [1, 3, 5],
      opening: 'Más tarde, Hugo escribe una entrada de diario que se centra menos en la ruta y más en el cambio de su reacción.',
      closing: 'Al principio, la cancelación parecía el final del viaje. Quedarse sin batería empeoró la situación porque no podía consultar otro horario. Cuando una comerciante ofreció un cargador, Hugo dejó de preocuparse y comparó opciones. El tren era más lento que el autobús previsto, pero llegó a la costa ese mismo día. Al llegar llamó a sus primos y explicó la secuencia con primero, después, luego y finalmente. Esos marcadores permiten seguir los hechos y su actitud.',
    },
    {
      details: [1, 3, 5],
      opening: 'Boletín del barrio: la columna de historias de este mes publica un viaje que salió mal dos veces en la misma mañana, y el truco del propio narrador para mantener el orden cuando la cuenta de viva voz.',
      closing: 'Hugo envió su historia del viernes después de que sus primos le pidieran repetirla dos veces en la misma cena: una para el argumento y otra para el final. Los editores conservaron sus marcadores temporales en los márgenes, porque el problema, la ayuda y el final solo se leen con claridad en ese orden, y añadieron una línea invitando a los lectores a probar el mismo método con sus propios desastres de viaje. La columna cierra con una pregunta para el mes próximo: ¿qué viaje te enseñó más?',
    },
    {
      details: [0, 2, 4],
      opening: 'Hilo familiar del domingo por la tarde: los primos que faltaron a la cena le piden a Hugo la historia por escrito, y sus mensajes llegan uno a uno, cada uno un poco más largo que el anterior.',
      closing: 'Primero llega el autobús cancelado, después el teléfono sin batería y luego la comerciante con el cargador y la idea del tren. Un primo interrumpe para preguntar si se preocupó, y Hugo responde que la primera hora fue la peor y que el panel de horarios lo hacía todo parecer definitivo. Otra pregunta qué cambiaría ahora, y él contesta que llevaría una copia en papel del horario junto al teléfono. Su último mensaje aterriza en la costa, a tiempo esa tarde, añade que el tren local era más lento pero llegó, y cierra con una promesa: el año que viene llevará una batería de repuesto y contará la historia en la mesa, en persona.',
    }),
  }),
  'a2-opinions': Object.freeze({
    en: readingQuad('a2-opinions', 'en', {
      details: [0, 2, 4],
      opening: 'The community film club has one evening available and must choose which fictional film to screen first.',
      closing: 'Members agree to compare the same three features instead of repeating personal likes: story, pace, and value for discussion. The shorter comedy may be easier entertainment, while the slower drama offers more character development. Irene acknowledges the comedy’s strength before explaining why she still supports the drama. This makes her disagreement sound fair rather than dismissive. The club chooses one film for the present meeting and protects the other choice by giving it a date next month.',
    }, {
      details: [1, 3, 5],
      opening: 'Club newsletter: why “Quiet Harbor” was selected now and “The Last Tram” was not rejected.',
      closing: 'The decision comes from the purpose of this month’s meeting. Members want a film that supports a longer conversation, so the first title fits better despite its slower pace. The second title remains popular because it is concise and funny. Instead of declaring one film simply good and the other bad, the group records the qualities behind each preference. Scheduling the comedy for next month turns disagreement into a workable program. Both viewpoints influence the final calendar.',
    },
    {
      details: [1, 3, 5],
      opening: 'Film club newsletter: how this month’s choice was made without calling either film the wrong one. The committee met once, argued politely for an hour, and left with a program instead of a winner, and the minutes fit on one page.',
      closing: 'Members compared story, pace, and discussion value instead of counting votes, and both titles keep a place in the program. Irene’s argument for the slower drama, and the comedy’s date next month, came out of the same calm conversation, and the note ends by inviting anyone who disagrees to say so at the screening. The club wants the debate after the film, not before it, and the calendar now says so.',
    },
    {
      details: [0, 2, 4],
      opening: 'Members’ thread after the vote, five short messages from five different people: the film club chat stays busy long after the committee has packed up the chairs and switched off the projector.',
      closing: 'One member defends the comedy as the funnier evening and asks why pace should count against it. Irene answers that she laughed too, and that her vote was about the discussion that follows the film, not about the laughing. A third member points out that both films cost the same to screen, which ends the only practical objection. Someone proposes watching the comedy first next month, and two others agree within minutes. A fourth member only asks for popcorn. The thread closes with the calendar pinned, the projector off, and a friendly warning from Irene that the drama may be slower, but that nobody will leave without something to argue about afterwards.',
    }),
    es: readingQuad('a2-opinions', 'es', {
      details: [0, 2, 4],
      opening: 'El cineclub comunitario dispone de una sola tarde y debe elegir qué película ficticia proyectará primero.',
      closing: 'Los miembros acuerdan comparar los mismos tres aspectos en vez de repetir gustos: historia, ritmo y valor para el debate. La comedia más corta puede entretener con facilidad, mientras el drama lento desarrolla mejor a los personajes. Irene reconoce la ventaja de la comedia antes de defender el drama. Así, el desacuerdo resulta justo, no despectivo. El club elige una película para la sesión actual y protege la otra opción al darle una fecha el mes siguiente.',
    }, {
      details: [1, 3, 5],
      opening: 'Boletín del club: por qué se eligió «Puerto tranquilo» ahora sin rechazar «El último tranvía».',
      closing: 'La decisión responde al propósito de la reunión de este mes. Los miembros quieren una película que permita conversar más tiempo, por eso el primer título encaja mejor aunque sea más lento. La segunda película sigue gustando porque es breve y divertida. En vez de declarar una buena y otra mala, el grupo anota las cualidades de cada preferencia. Programar la comedia para el mes siguiente convierte el desacuerdo en un plan viable. Las dos opiniones influyen en el calendario.',
    },
    {
      details: [1, 3, 5],
      opening: 'Boletín del cineclub: cómo se eligió la película de este mes sin decir que ninguna estaba mal. La comisión se reunió una vez, discutió con educación durante una hora y salió con un programa en lugar de una ganadora.',
      closing: 'Los miembros compararon historia, ritmo y valor para el debate en vez de contar votos, y los dos títulos conservan su lugar en el programa. El argumento de Irene a favor del drama lento, y la fecha de la comedia el mes que viene, salieron de la misma conversación tranquila. La nota termina invitando a quien discrepe a decirlo en la proyección: el club quiere el debate después de la película, no antes.',
    },
    {
      details: [0, 2, 4],
      opening: 'Hilo de mensajes de los socios después de la votación: el chat del cineclub sigue animado mucho después de que la comisión guarde las sillas y apague el proyector.',
      closing: 'Un socio defiende la comedia como la velada más divertida y pregunta por qué el ritmo debe contar en su contra. Irene contesta que ella también se rio, y que su voto iba sobre el debate posterior a la película, no sobre la risa. Un tercer miembro señala que proyectar las dos cuesta lo mismo, y con eso se cierra la única objeción práctica. Alguien propone ver la comedia el mes que viene primero, y dos personas más lo aprueban en minutos. Un cuarto solo pide palomitas. El hilo termina con el calendario fijado y una advertencia amable de Irene: el drama será más lento, pero nadie se irá sin algo que discutir.',
    }),
  }),
  'b1-narratives': Object.freeze({
    en: readingPair('b1-narratives', 'en', {
      details: [0, 2, 4],
      opening: 'In a local-history podcast, Jamal is asked to identify one moment that changed the direction of his working life.',
      closing: 'The presenter first invites him to describe what his role was before the workshop lost its coordinator. Jamal explains that he handled preparation but avoided speaking in front of a group. When no replacement was available, he volunteered for a single meeting rather than promising to lead the entire program. That distinction matters: the career change did not happen instantly. His first session ran late, and several instructions confused participants. He read their comments, shortened the opening, and added a visible agenda. The revised format worked better at the next meeting. Only after this experience did he begin formal facilitation training. In the edited episode, the earlier background, the unexpected vacancy, Jamal’s decision, and the later consequence remain in a clear sequence.',
    }, {
      details: [1, 3, 5],
      opening: 'The podcast producer writes an editorial note explaining why Jamal’s story was reorganized before publication.',
      closing: 'In the raw interview, Jamal moved repeatedly between his current job, the first difficult meeting, and memories of working behind the scenes. Every point was relevant, but the timeline was hard to follow. The producer therefore opens with his former role and saves the career outcome for the end. The failed first session stays in the middle because it prevents the story from sounding like effortless success. Participant feedback then provides a believable bridge between the problem and Jamal’s decision to train. Short signals such as “before that,” “while the team searched,” and “as a result” help listeners locate each event. The final version preserves Jamal’s meaning while making the turning point and its consequences easy to reconstruct for a listener hearing the story once.',
    }),
    es: readingPair('b1-narratives', 'es', {
      details: [0, 2, 4],
      opening: 'En un pódcast de historia local, le piden a Jamal que identifique un momento que cambió la dirección de su vida profesional.',
      closing: 'La presentadora le invita primero a describir su función antes de que el taller perdiera a la coordinadora. Jamal explica que preparaba materiales, pero evitaba hablar ante el grupo. Como no había reemplazo, se ofreció para una sola reunión, no para dirigir todo el programa. Esa diferencia importa: el cambio profesional no ocurrió de inmediato. La primera sesión terminó tarde y varias instrucciones confundieron a los participantes. Jamal leyó los comentarios, acortó la apertura y añadió un orden del día visible. La siguiente reunión funcionó mejor. Solo después empezó una formación como facilitador. En el episodio editado, los antecedentes, la vacante inesperada, la decisión y la consecuencia mantienen una secuencia clara para quien escucha la historia una sola vez.',
    }, {
      details: [1, 3, 5],
      opening: 'La productora del pódcast escribe una nota editorial para explicar por qué reorganizó la historia de Jamal antes de publicarla.',
      closing: 'En la entrevista original, Jamal pasaba varias veces del trabajo actual a la primera reunión difícil y después a sus años entre bastidores. Todos los datos eran pertinentes, pero costaba seguir la cronología. Por eso, la productora abre con la función anterior y reserva el cambio profesional para el final. Mantiene el fracaso de la primera sesión en el centro porque evita que la historia parezca un éxito sin esfuerzo. Los comentarios del público crean un puente creíble entre el problema y la decisión de formarse. Señales como «antes», «mientras el equipo buscaba» y «como resultado» sitúan cada hecho. La versión final conserva el sentido de Jamal y permite reconstruir el punto decisivo y sus consecuencias al escuchar el episodio una sola vez.',
    }),
  }),
  'b1-problem-solving': Object.freeze({
    en: readingPair('b1-problem-solving', 'en', {
      details: [0, 2, 4],
      opening: 'Rosa opens the volunteer meeting by separating the event’s essential purpose from the parts that can still change.',
      closing: 'The group agrees that cancelling immediately would ignore several workable alternatives. They list the indoor hall, a shorter program, and postponement, then compare each option against the same constraints. The hall protects the event from rain but has less space. A shorter program reduces equipment and staffing needs but requires early communication with performers. Postponement preserves the original plan, although it risks losing volunteers and bookings. Rosa recommends combining the first two options because the cost fits the remaining budget and four volunteers can manage the smaller program. The team checks the new total, confirms the hall’s availability, and assigns a person to venue, performers, and public updates. Their decision includes owners, deadlines, and a review point, so it can be acted on after the meeting.',
    }, {
      details: [1, 3, 5],
      opening: 'Action record from the delayed community-event meeting: this document shows how the team moved from three constraints to a practical recovery plan.',
      closing: 'Four volunteers will attend on the revised date, which means the original staffing pattern is no longer possible. The team protects the welcome desk and main activity, then removes two optional equipment stations. The indoor hall costs less than replacing rain-damaged equipment and is available for the needed hours. Rosa asks one volunteer to confirm the booking, another to contact performers, and a third to publish the shorter timetable. She keeps responsibility for the budget and a final readiness check. Each action has a completion time and a backup contact. The event will be smaller than first imagined, but it still serves the community and can be delivered safely. A written review two days later will decide whether any remaining item needs help.',
    }),
    es: readingPair('b1-problem-solving', 'es', {
      details: [0, 2, 4],
      opening: 'Rosa abre la reunión del voluntariado separando el propósito esencial del evento de las partes que todavía pueden cambiar.',
      closing: 'El grupo reconoce que cancelar de inmediato ignoraría varias alternativas viables. Anota el salón cubierto, un programa más corto y el aplazamiento, y compara cada opción con las mismas limitaciones. El salón protege de la lluvia, pero tiene menos espacio. Un programa reducido necesita menos equipo y personal, aunque exige avisar pronto a los participantes. Aplazar conserva el plan original, pero puede hacer que pierdan voluntarios y reservas. Rosa recomienda combinar las dos primeras opciones porque el coste cabe en el presupuesto y cuatro personas pueden gestionar el formato reducido. El equipo comprueba el total, confirma la disponibilidad y asigna responsables para el lugar, los participantes y la comunicación pública. La decisión incluye personas y plazos, por lo que puede ponerse en marcha.',
    }, {
      details: [1, 3, 5],
      opening: 'Registro de acciones de la reunión: el documento muestra cómo el equipo pasó de tres limitaciones a un plan práctico para recuperar el evento.',
      closing: 'Cuatro voluntarios asistirán en la nueva fecha, así que ya no sirve la distribución original. El equipo protege la recepción y la actividad principal, y elimina dos puestos opcionales. El salón cubierto cuesta menos que sustituir material dañado por la lluvia y está disponible durante las horas necesarias. Rosa pide a una persona que confirme la reserva, a otra que contacte con quienes participan y a una tercera que publique el horario reducido. Ella conserva el control del presupuesto y la revisión final. Cada acción tiene una hora límite y un contacto alternativo. El evento será menor de lo previsto, pero seguirá sirviendo a la comunidad y podrá realizarse con seguridad. Dos días después revisarán por escrito si queda alguna tarea sin apoyo.',
    }),
  }),
  'b1-media-news': Object.freeze({
    en: readingPair('b1-media-news', 'en', {
      details: [0, 2, 4],
      opening: 'During a newsroom briefing, Ethan projects the viral claim beside the original city notice and asks the team to compare the wording.',
      closing: 'The viral post removes two limits contained in the source: the closure affects one entrance, not the whole park, and lasts two weeks, not permanently. A reporter calls the city office to confirm whether paths and other entrances will remain available. The answer supports the notice and adds one useful detail about access. Ethan warns that the correction should not repeat the false headline so dramatically that readers remember it better than the facts. The team writes a clear lead stating what is closed, for how long, and what remains open. It links directly to the notice and identifies the city contact as confirmation. Any assumption about future work is left out because the available evidence does not support it.',
    }, {
      details: [1, 3, 5],
      opening: 'Published correction and editor’s note: North Park remains open while one entrance undergoes temporary fictional maintenance.',
      closing: 'An earlier social-media headline described the situation as a permanent park closure. That wording was inaccurate because it changed both the scale and the duration of the official notice. The newsroom reviewed the source document, contacted the city, and checked access information before updating the story. Visitors can use the other entrances and most paths during the two-week work period. The article now distinguishes the confirmed maintenance schedule from speculation about what might happen later. The editor’s note also records the correction transparently instead of silently replacing the old wording. Readers receive the practical access information first, followed by a short explanation of how the error occurred and which sources were used to resolve it responsibly, promptly, and transparently.',
    }),
    es: readingPair('b1-media-news', 'es', {
      details: [0, 2, 4],
      opening: 'Durante una reunión de redacción, Ethan proyecta la afirmación viral junto al aviso municipal y pide comparar las palabras utilizadas.',
      closing: 'La publicación elimina dos límites presentes en la fuente: el cierre afecta a una entrada, no al parque entero, y dura dos semanas, no para siempre. Una periodista llama al ayuntamiento para confirmar si los caminos y otros accesos seguirán disponibles. La respuesta coincide con el aviso y añade un dato útil sobre el acceso. Ethan advierte que la corrección no debe repetir el titular falso de forma tan llamativa que el público recuerde mejor el error. El equipo redacta una entrada clara con qué cierra, durante cuánto tiempo y qué permanece abierto. Enlaza el aviso e identifica la confirmación municipal. Excluye cualquier suposición sobre obras futuras porque las pruebas disponibles no la sostienen todavía.',
    }, {
      details: [1, 3, 5],
      opening: 'Corrección publicada y nota editorial: el Parque Norte sigue abierto mientras una entrada permanece cerrada por un mantenimiento ficticio.',
      closing: 'Un titular anterior describía la situación como el cierre permanente del parque. Esa formulación era incorrecta porque cambiaba la extensión y la duración del aviso oficial. La redacción revisó el documento, contactó con el ayuntamiento y comprobó la información de acceso antes de actualizar la noticia. El público puede usar las demás entradas y la mayoría de los caminos durante las dos semanas. El artículo distingue ahora el calendario confirmado de cualquier especulación posterior. La nota editorial registra la corrección de forma transparente en vez de sustituir el texto en silencio. Los lectores reciben primero la información práctica y después una explicación breve del error y de las fuentes utilizadas para resolverlo con responsabilidad editorial, precisión y total transparencia.',
    }),
  }),
  'b1-culture': Object.freeze({
    en: readingPair('b1-culture', 'en', {
      details: [0, 2, 4],
      opening: 'Before her first dinner with a host family, Mina decides to ask about this particular home rather than rely on broad cultural rules.',
      closing: 'The message about arriving at seven gives her a clear time without suggesting that every household follows the same schedule. At the door, she notices shoes near the entrance and offers to remove hers. The host explains that guests may choose, so Mina follows the stated preference instead of treating the objects as a command. Later, a second serving creates another moment of uncertainty. Mina has learned that repeated offers can express warmth, but she does not know what refusing means in this family. Her direct, polite question allows the host to say that no refusal will cause offence. Their exchange turns possible embarrassment into useful information. The successful visit depends on curiosity, clarification, and respect for individual preferences.',
    }, {
      details: [1, 3, 5],
      opening: 'After dinner, Mina writes a reflection for her intercultural course about three assumptions she checked instead of silently accepting.',
      closing: 'Her first question concerned time: “come at seven” meant arrive at seven, while the meal itself would begin later. Her second concerned shoes, which were optional in this home despite what she had expected. The final question concerned food. A generous second offer did not create an obligation to accept another portion. Mina notes that the useful lesson is not a new list of rules about a whole country. It is a method for uncertain moments: observe, ask without judgment, listen to the answer, and adapt to the people present. She also records the language that allowed her to refuse warmly. The host’s open response and Mina’s willingness to clarify prevented either person from assigning a negative meaning to the other’s behavior.',
    }),
    es: readingPair('b1-culture', 'es', {
      details: [0, 2, 4],
      opening: 'Antes de su primera cena con una familia anfitriona, Mina decide preguntar por esa casa concreta en vez de confiar en reglas culturales generales.',
      closing: 'El mensaje sobre las siete le da una hora clara sin sugerir que todos los hogares siguen el mismo horario. En la entrada ve zapatos y ofrece quitarse los suyos. La familia explica que cada persona puede elegir, así que Mina sigue la preferencia expresada y no interpreta los objetos como una orden. Más tarde, una segunda ración crea otra duda. Mina sabe que repetir un ofrecimiento puede expresar cercanía, pero desconoce qué significa rechazarlo en esa familia. Su pregunta directa y cortés permite aclarar que nadie se ofenderá. El intercambio convierte una posible incomodidad en información útil. La visita funciona gracias a la curiosidad, la aclaración y el respeto por preferencias individuales.',
    }, {
      details: [1, 3, 5],
      opening: 'Después de la cena, Mina escribe una reflexión para su curso intercultural sobre tres supuestos que comprobó en lugar de aceptarlos en silencio.',
      closing: 'La primera pregunta era sobre la hora: «ven a las siete» significaba llegar entonces, aunque la comida empezaría más tarde. La segunda trataba de los zapatos, que eran opcionales en esa casa a pesar de lo que esperaba. La última se refería a la comida. Un segundo ofrecimiento generoso no obligaba a aceptar otra ración. Mina concluye que la lección no consiste en añadir reglas sobre un país entero. Consiste en observar, preguntar sin juzgar, escuchar y adaptarse a las personas presentes. También anota la frase que le permitió rechazar con amabilidad. La respuesta abierta de la familia y la disposición de Mina para aclarar evitaron que cualquiera atribuyera un significado negativo al comportamiento de la otra persona.',
    }),
  }),
  'b1-work-meetings': Object.freeze({
    en: readingPair('b1-work-meetings', 'en', {
      details: [0, 2, 4],
      opening: 'Carlos reviews the agenda during a hybrid project meeting and notices that several verbs describe activity without assigning responsibility.',
      closing: '“Support” may mean provide advice, edit the file, or own the final result, so Carlos asks the team to replace it with a named action. Mira agrees to clean and upload the data file by Thursday morning. Carlos will draft the client update after the upload, and Jo will approve it before the Friday release check. The team also identifies what happens if Mira finds missing records: she will flag them in the shared channel rather than wait for the next meeting. Carlos reads every action back with one owner and one time. Remote participants confirm in the chat, creating a written record. The meeting ends only after the agenda has become a sequence of accountable, checkable commitments.',
    }, {
      details: [1, 3, 5],
      opening: 'Follow-up from the hybrid meeting: this message replaces ambiguous promises with a short table of owners, deadlines, and evidence of completion.',
      closing: 'Mira owns the cleaned data file and will post its link on Thursday. Carlos owns the client message and will attach the final draft to the same thread. Jo owns approval and the Friday release decision. The design team remains available for questions but is not listed as the owner of another person’s task. For each line, the record states what visible result will count as complete. A missing file, absent approval, or unresolved data issue therefore becomes easy to identify before Friday. Team members can raise a problem in writing and request help without changing ownership silently. This follow-up gives in-room and remote participants the same information and provides the next meeting with a precise starting point.',
    }),
    es: readingPair('b1-work-meetings', 'es', {
      details: [0, 2, 4],
      opening: 'Carlos revisa el orden del día durante una reunión híbrida y observa que varios verbos describen actividad sin asignar responsabilidad.',
      closing: '«Apoyar» puede significar aconsejar, editar el archivo o responder del resultado, por eso Carlos pide sustituirlo por una acción con nombre propio. Mira acepta limpiar y subir el archivo el jueves por la mañana. Carlos redactará la comunicación al cliente después de la subida y Jo la aprobará antes de la revisión del viernes. También acuerdan qué ocurrirá si faltan registros: Mira los señalará en el canal compartido sin esperar a otra reunión. Carlos repite cada acción con una persona y una hora. Quienes participan a distancia confirman por chat y crean un registro escrito. La reunión termina cuando el orden del día se convierte en compromisos verificables para todas las personas presentes.',
    }, {
      details: [1, 3, 5],
      opening: 'Seguimiento de la reunión híbrida: el mensaje sustituye promesas ambiguas por una tabla breve de responsables, plazos y pruebas de finalización.',
      closing: 'Mira responde del archivo limpio y publicará el enlace el jueves. Carlos responde del mensaje al cliente y adjuntará el borrador final en el mismo hilo. Jo responde de la aprobación y de la decisión del viernes. El equipo de diseño puede resolver preguntas, pero no figura como responsable de una tarea ajena. Cada línea indica qué resultado visible contará como completo. Así, un archivo ausente, una aprobación pendiente o un problema de datos se detectan antes del viernes. El equipo puede pedir ayuda por escrito sin cambiar la responsabilidad en silencio. El seguimiento ofrece la misma información a quienes están en la sala y a distancia, y da un punto de partida preciso a la próxima reunión.',
    }),
  }),
  'b1-reasons-arguments': Object.freeze({
    en: readingPair('b1-reasons-arguments', 'en', {
      details: [0, 2, 4],
      opening: 'Grace addresses the library forum with a proposal designed to answer both the access problem and the budget objection.',
      closing: 'She begins with the practical effect of the current schedule: many residents who work on Saturday cannot arrive before closing. She does not claim that longer hours are free or that demand is already proven. Instead, she accepts the staffing estimate and narrows her proposal to a six-week trial. During the pilot, the library would record entries, computer use, and brief voluntary feedback during the additional hours. A weekend shift would still cost money, but the limited period places a boundary on that commitment. Grace also proposes a review date and criteria for stopping, changing, or continuing the schedule. By acknowledging the strongest objection and attaching evidence to a reversible decision, she offers the forum a balanced way to test the benefit.',
    }, {
      details: [1, 3, 5],
      opening: 'Forum decision note: residents support a limited Saturday-hours pilot, subject to staffing confirmation and a public review after six weeks.',
      closing: 'The note records two reasons for the trial. First, the existing 14:00 closing time prevents some working families from using the building. Second, sign-in data from actual extended hours will be more useful than assumptions about demand. The cost objection remains part of the decision, so the pilot requires one extra shift rather than a permanent schedule change. Staff will track attendance and any effect on other services without collecting unnecessary personal information. At the review meeting, the library will compare use, cost, and feedback against the published criteria. If participation is low or the staffing burden is unreasonable, the hours can return to the former pattern. The forum therefore authorizes a test, not an unlimited promise, and keeps the long-term decision open.',
    }),
    es: readingPair('b1-reasons-arguments', 'es', {
      details: [0, 2, 4],
      opening: 'Grace interviene en el foro de la biblioteca con una propuesta que responde al problema de acceso y a la objeción presupuestaria.',
      closing: 'Empieza por el efecto práctico del horario: muchas personas que trabajan el sábado no llegan antes del cierre. No afirma que ampliar las horas sea gratis ni que la demanda esté demostrada. Acepta la estimación de personal y limita la propuesta a una prueba de seis semanas. Durante el piloto, la biblioteca registraría entradas, uso de ordenadores y comentarios voluntarios breves en las horas añadidas. El turno extra sigue costando dinero, pero el periodo limitado pone un límite al compromiso. Grace propone también una fecha de revisión y criterios para detener, cambiar o continuar el horario. Al reconocer la objeción más fuerte y vincular las pruebas con una decisión reversible, ofrece una forma equilibrada de comprobar el beneficio.',
    }, {
      details: [1, 3, 5],
      opening: 'Nota de decisión del foro: se apoya una prueba limitada de horario ampliado los sábados, con confirmación de personal y revisión pública tras seis semanas.',
      closing: 'La nota registra dos razones. Primero, el cierre a las 14:00 impide usar el edificio a algunas familias trabajadoras. Segundo, los datos reales de las horas ampliadas serán más útiles que las suposiciones. La objeción de coste sigue formando parte de la decisión, por lo que el piloto requiere un turno adicional, no un cambio permanente. El personal anotará la asistencia y cualquier efecto en otros servicios sin recoger información personal innecesaria. En la revisión, la biblioteca comparará uso, coste y opiniones con criterios publicados. Si la participación es baja o la carga resulta excesiva, podrá recuperar el horario anterior. El foro autoriza una prueba, no una promesa ilimitada, y deja abierta la decisión a largo plazo.',
    }),
  }),
});

// A0 chapters keep their two tiny live readings at slots 0 and 1 and take the
// new community-flyer and message-thread texts at slots 2 and 3; the long A0
// entries inside FOUNDATION_READINGS remain in the file but are not served.
const A0_READINGS_EXTENDED = Object.freeze(Object.fromEntries(
  Object.keys(A0_READINGS).map((topicId) => [topicId, Object.freeze({
    en: Object.freeze([...A0_READINGS[topicId].en, FOUNDATION_READINGS[topicId].en[2], FOUNDATION_READINGS[topicId].en[3]]),
    es: Object.freeze([...A0_READINGS[topicId].es, FOUNDATION_READINGS[topicId].es[2], FOUNDATION_READINGS[topicId].es[3]]),
  })]),
));

export const EN_ES_AUTHENTIC_READINGS_FOUNDATION = Object.freeze({ ...FOUNDATION_READINGS, ...A0_READINGS_EXTENDED });
