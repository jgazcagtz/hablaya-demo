// Spoken activities share this catalog between server validation and the UI.
// Instructions stay server-owned; visible copy exists for all app languages.
export const VOICE_ACTIVITY_MODES = Object.freeze(['story_relay', 'clarify_confirm', 'explain_compare']);

export const VOICE_ACTIVITY_COPY = Object.freeze({
  en: [
    ['Story relay', 'Build a short story together, one spoken turn at a time.'],
    ['Clarify and confirm', 'Ask for a missing detail, then confirm what you understood.'],
    ['Explain and compare', 'Compare two choices aloud and explain your preference.'],
  ],
  es: [
    ['Historia por turnos', 'Construyan una historia corta, con una intervención oral por turno.'],
    ['Aclarar y confirmar', 'Pregunta por un detalle que falta y confirma lo que entendiste.'],
    ['Explicar y comparar', 'Compara dos opciones en voz alta y explica cuál prefieres.'],
  ],
  pt: [
    ['História por turnos', 'Construam uma história curta, com uma fala de cada vez.'],
    ['Esclarecer e confirmar', 'Pergunte sobre um detalhe que falta e confirme o que entendeu.'],
    ['Explicar e comparar', 'Compare duas opções em voz alta e explique qual prefere.'],
  ],
  fr: [
    ['Histoire à deux voix', 'Construisez une courte histoire, une intervention orale à la fois.'],
    ['Clarifier et confirmer', 'Demandez une précision, puis confirmez ce que vous avez compris.'],
    ['Expliquer et comparer', 'Comparez deux possibilités à voix haute et expliquez votre préférence.'],
  ],
  it: [
    ['Storia a turni', 'Costruite una breve storia insieme, un intervento orale alla volta.'],
    ['Chiarire e confermare', 'Chiedi un dettaglio mancante, poi conferma ciò che hai capito.'],
    ['Spiegare e confrontare', 'Confronta due opzioni a voce e spiega quale preferisci.'],
  ],
  de: [
    ['Geschichte im Wechsel', 'Erzählt gemeinsam eine kurze Geschichte, abwechselnd Satz für Satz.'],
    ['Nachfragen und bestätigen', 'Frage nach einem fehlenden Detail und bestätige, was du verstanden hast.'],
    ['Erklären und vergleichen', 'Vergleiche zwei Möglichkeiten laut und begründe deine Wahl.'],
  ],
  ja: [
    ['交代で物語づくり', '一回ずつ交代で話しながら、短い物語を一緒につくりましょう。'],
    ['聞き返して確認', '足りない情報を質問して、理解した内容を確認しましょう。'],
    ['説明して比較', '二つの選択肢を声に出して比較し、どちらがよいか理由を話しましょう。'],
  ],
  zh: [
    ['轮流讲故事', '轮流开口，一起编一个简短的故事。'],
    ['询问并确认', '询问缺少的细节，再确认自己理解的内容。'],
    ['解释与比较', '开口比较两个选项，并解释你更喜欢哪一个。'],
  ],
  ko: [
    ['번갈아 이야기 만들기', '한 번씩 번갈아 말하며 짧은 이야기를 함께 만들어요.'],
    ['다시 묻고 확인하기', '빠진 정보를 질문하고 이해한 내용을 확인해요.'],
    ['설명하고 비교하기', '두 선택지를 말로 비교하고 어떤 쪽을 선호하는지 설명해요.'],
  ],
  ar: [
    ['قصة بالتناوب', 'ابنوا قصة قصيرة معًا، بمداخلة شفهية واحدة في كل دور.'],
    ['الاستيضاح والتأكيد', 'اسأل عن تفصيل ناقص، ثم أكد ما فهمته.'],
    ['الشرح والمقارنة', 'قارن بين خيارين بصوت عالٍ واشرح أيهما تفضل.'],
  ],
  hi: [
    ['बारी-बारी से कहानी', 'बारी-बारी से बोलते हुए मिलकर एक छोटी कहानी बनाइए।'],
    ['पूछें और पुष्टि करें', 'छूटी हुई जानकारी पूछिए, फिर बताइए कि आपने क्या समझा।'],
    ['समझाएँ और तुलना करें', 'बोलकर दो विकल्पों की तुलना कीजिए और अपनी पसंद का कारण बताइए।'],
  ],
  nl: [
    ['Samen een verhaal', 'Bouw samen een kort verhaal op door om de beurt te spreken.'],
    ['Doorvragen en bevestigen', 'Vraag naar een ontbrekend detail en bevestig wat je hebt begrepen.'],
    ['Uitleggen en vergelijken', 'Vergelijk twee opties hardop en leg je voorkeur uit.'],
  ],
  pl: [
    ['Historia na zmianę', 'Stwórzcie razem krótką historię, mówiąc na zmianę.'],
    ['Dopytaj i potwierdź', 'Zapytaj o brakujący szczegół, a potem potwierdź, co rozumiesz.'],
    ['Wyjaśnij i porównaj', 'Porównaj na głos dwie możliwości i uzasadnij swój wybór.'],
  ],
  tr: [
    ['Sırayla hikâye', 'Sırayla konuşarak birlikte kısa bir hikâye oluşturun.'],
    ['Açıklığa kavuştur ve doğrula', 'Eksik bir ayrıntıyı sor, sonra anladığını doğrula.'],
    ['Açıkla ve karşılaştır', 'İki seçeneği sesli olarak karşılaştır ve tercihini açıkla.'],
  ],
  id: [
    ['Cerita bergantian', 'Bangun cerita pendek bersama dengan berbicara secara bergantian.'],
    ['Perjelas dan pastikan', 'Tanyakan detail yang kurang, lalu pastikan pemahamanmu.'],
    ['Jelaskan dan bandingkan', 'Bandingkan dua pilihan secara lisan dan jelaskan pilihanmu.'],
  ],
  ru: [
    ['История по очереди', 'Создайте вместе короткую историю, рассказывая по очереди.'],
    ['Уточни и подтверди', 'Спроси о недостающей детали, затем подтверди, что удалось понять.'],
    ['Объясни и сравни', 'Сравни вслух два варианта и объясни свой выбор.'],
  ],
});

export function voiceActivityCopy(mode, language = 'en') {
  const index = VOICE_ACTIVITY_MODES.indexOf(mode);
  if (index < 0) return null;
  const [title, hint] = (VOICE_ACTIVITY_COPY[language] || VOICE_ACTIVITY_COPY.en)[index];
  return { title, hint };
}
