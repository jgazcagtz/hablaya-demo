import fs from 'node:fs';
import path from 'node:path';

const LANGS = ['es', 'en', 'pt', 'fr', 'it', 'de', 'ja', 'zh', 'ko', 'ar', 'hi', 'nl', 'pl', 'tr', 'id', 'ru'];
const UI_DIR = 'i18n';

function readJson(file) {
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

function writeJson(file, data) {
  fs.writeFileSync(file, `${JSON.stringify(data, null, 2)}\n`, 'utf8');
}

function merge(target, source) {
  for (const [key, value] of Object.entries(source || {})) {
    if (value && typeof value === 'object' && !Array.isArray(value)) {
      if (!target[key] || typeof target[key] !== 'object' || Array.isArray(target[key])) target[key] = {};
      merge(target[key], value);
    } else {
      target[key] = value;
    }
  }
  return target;
}

function mergeMissing(target, source) {
  for (const [key, value] of Object.entries(source || {})) {
    if (value && typeof value === 'object' && !Array.isArray(value)) {
      if (!target[key] || typeof target[key] !== 'object' || Array.isArray(target[key])) target[key] = {};
      mergeMissing(target[key], value);
    } else if (target[key] === undefined || target[key] === null || target[key] === '') {
      target[key] = value;
    }
  }
  return target;
}

const enFile = path.join(UI_DIR, 'en.json');
const en = readJson(enFile);

const base = {
  story: en.story,
  cafe: en.cafe,
  karaoke: en.karaoke,
  mirror: en.mirror,
  practice: {
    ...(en.practice || {}),
    title: 'Practice Studio',
    sub: 'Pick a focused session. Real context, your level, your pace.',
    recommended: 'Recommended next',
    recommendedBody: 'Start with a 4-step mix that alternates listening, recall, speaking, and saving.',
    startMixed: 'Start mix',
    studioHint: 'Switch modes any time.',
    flow: {
      ...(en.practice?.flow || {}),
      arcade: 'Play Image Quest',
      arcadeBody: 'Turn recall into visual arcade reps.'
    },
    focus: { listening: 'Listening', speaking: 'Speaking', vocab: 'Vocab', interleaving: 'Mixed reps' },
    mixed: {
      title: 'Mixed Practice',
      sub: 'Listen, choose, speak, and save new words in one adaptive round.',
      loading: 'Building your mixed round...',
      listen: 'Listen',
      choice: 'Choose',
      speak: 'Speak',
      save: 'Save',
      play: 'Play audio',
      gotIt: 'I got it',
      record: 'Record',
      stop: 'Stop',
      saveWord: 'Save word',
      saved: 'Saved',
      next: 'Next step',
      completeTitle: 'Studio round complete',
      completeBody: 'You finished {n} interleaved reps.',
      tryAgain: 'Try another mix',
      back: 'Back to studio',
      fallback: 'Using starter practice while AI warms up.',
      score: 'score',
      promptListen: 'Play the audio, then pick the meaning in your head.',
      promptChoice: 'Choose the best answer.',
      promptSpeak: 'Say the sentence out loud.',
      promptSave: 'Save this useful word to your deck.',
      goal: 'Goal',
      hiddenUntilAudio: 'Text unlocks after you listen.',
      pronunciationCoach: 'Shadow the phrase, then record. Your score and weak words count toward pronunciation progress.',
      grammarCoach: 'Notice the pattern, choose the clean sentence, then say it aloud.',
      travelCoach: 'Treat this like a real travel moment: understand, reply, and save the survival phrase.',
      workCoach: 'Answer like an interview: concise, polite, and structured.',
      listeningCoach: 'Listen before reading. Your completion should prove listening, not guessing from text.',
      weakWords: 'Weak words'
    }
  },
  games: {
    ...(en.games || {}),
    generating: 'Building a fresh round...',
    generatedMeta: '{n}/{total} - {source}',
    fallbackRound: 'Starter round loaded.',
    sourceAi: 'AI coach',
    imageQuest: {
      title: 'Image Quest',
      sub: 'Match a vivid scene to the right word.',
      meta: '{n}/{total} - {source}',
      prompt: 'Which word matches this scene?',
      completeTitle: 'Image quest complete',
      completeBody: 'You matched {n} visual clues.'
    },
    memory: {
      ...(en.games?.memory || {}),
      title: 'Emoji Memory Match',
      sub: 'Match words with emoji and image clues.',
      meta: '{matches}/{total} pairs',
      clue: 'visual clue'
    },
    soundPop: {
      title: 'Sound Pop',
      sub: 'Listen, then pop the matching word bubble.',
      meta: '{n}/{total} - {source}',
      prompt: 'Listen, then pop the matching bubble.',
      listenFirst: 'Play the sound first, then choose.',
      play: 'Play sound',
      playing: 'Playing...',
      completeTitle: 'Sound pop complete',
      completeBody: 'You popped {n} listening bubbles.'
    },
    feedback: {
      correct: 'Good match.',
      wrong: 'Correct answer: {answer}',
      meaning: 'Meaning',
      example: 'Example',
      hear: 'Hear it',
      match: 'Pair locked into memory.',
      tryAgain: 'Study the clue, then keep going.',
      tryPair: 'Not a pair yet. Compare the word and visual clue.'
    },
    context: {
      title: 'Context Quest',
      sub: 'Use context clues to pick the right phrase.',
      prompt: 'Use the sentence clue.',
      completeTitle: 'Context quest complete',
      completeBody: 'You solved {n} context clues.'
    },
    listening: {
      title: 'Listening Match',
      sub: 'Hear the sentence, then match what it means.',
      prompt: 'Listen and match',
      play: 'Play audio',
      playing: 'Playing...',
      completeTitle: 'Listening round complete',
      completeBody: 'You matched {n} listening prompts.'
    }
  },
  vocab: {
    ...(en.vocab || {}),
    smartEyebrow: 'Smart Review',
    smartSubtitle: 'Review with cards, cloze recall, listening, and speaking.',
    modeLabel: 'Review mode',
    mode: { card: 'Card', cloze: 'Cloze', listen: 'Listen', speak: 'Speak' },
    clozePrompt: 'Type the missing word.',
    clozePlaceholder: 'Missing word',
    listenPrompt: 'Listen and choose the word you heard.',
    listenPlay: 'Play audio',
    speakPrompt: 'Say it out loud and get pronunciation feedback.',
    speakStop: 'Stop',
    speakRecord: 'Record',
    speakSkip: 'Review as card',
    correctAnswer: 'Answer',
    reviewSaveFailed: "Couldn't save that review. Try again.",
    loadFailedTitle: 'Could not load your deck',
    loadFailedBody: 'Check your connection and try again.'
  }
};

const arcadeVisualOverrides = {
  en: {
    practice: { flow: { arcade: 'Play Image Quest', arcadeBody: 'Turn recall into visual arcade reps.' } },
    games: {
      imageQuest: { title: 'Image Quest', sub: 'Match a vivid scene to the right word.', meta: '{n}/{total} - {source}', prompt: 'Which word matches this scene?', completeTitle: 'Image quest complete', completeBody: 'You matched {n} visual clues.' },
      memory: { title: 'Emoji Memory Match', sub: 'Match words with emoji and image clues.', meta: '{matches}/{total} pairs', clue: 'visual clue' },
      soundPop: { title: 'Sound Pop', sub: 'Listen, then pop the matching word bubble.', meta: '{n}/{total} - {source}', prompt: 'Listen, then pop the matching bubble.', listenFirst: 'Play the sound first, then choose.', play: 'Play sound', playing: 'Playing...', completeTitle: 'Sound pop complete', completeBody: 'You popped {n} listening bubbles.' }
    }
  },
  es: {
    practice: { flow: { arcade: 'Jugar Image Quest', arcadeBody: 'Convierte palabras en escenas visuales.' } },
    games: {
      imageQuest: { title: 'Image Quest visual', sub: 'Relaciona una escena clara con la palabra correcta.', meta: '{n}/{total} - {source}', prompt: '¿Qué palabra coincide con esta escena?', completeTitle: 'Image Quest completado', completeBody: 'Relacionaste {n} pistas visuales.' },
      memory: { title: 'Memoria con emojis', sub: 'Une palabras con pistas de emoji e imagen.', meta: '{matches}/{total} grupos', clue: 'pista visual' },
      soundPop: { title: 'Sound Pop auditivo', sub: 'Escucha y toca la burbuja correcta.', meta: '{n}/{total} - {source}', prompt: 'Escucha y toca la burbuja que coincide.', listenFirst: 'Primero reproduce el sonido; luego elige.', play: 'Reproducir sonido', playing: 'Reproduciendo...', completeTitle: 'Sound Pop completado', completeBody: 'Tocaste {n} burbujas de escucha.' },
      feedback: { correct: 'Buena asociación.', wrong: 'Respuesta correcta: {answer}', meaning: 'Significado', example: 'Ejemplo', hear: 'Escucharlo', match: 'Pareja guardada en la memoria.', tryAgain: 'Estudia la pista y sigue.', tryPair: 'Todavía no es pareja. Compara la palabra con la pista visual.' }
    }
  },
  pt: {
    practice: { flow: { arcade: 'Jogar Image Quest', arcadeBody: 'Transforme palavras em cenas visuais.' } },
    games: {
      imageQuest: { title: 'Image Quest visual', sub: 'Combine uma cena clara com a palavra certa.', meta: '{n}/{total} - {source}', prompt: 'Qual palavra combina com esta cena?', completeTitle: 'Image Quest completo', completeBody: 'Voce combinou {n} pistas visuais.' },
      memory: { title: 'Memoria com emojis', sub: 'Combine palavras com pistas de emoji e imagem.', meta: '{matches}/{total} grupos', clue: 'pista visual' },
      soundPop: { title: 'Sound Pop de escuta', sub: 'Ouça e toque a bolha correta.', meta: '{n}/{total} - {source}', prompt: 'Ouça e toque a bolha correspondente.', play: 'Tocar som', playing: 'Tocando...', completeTitle: 'Sound Pop completo', completeBody: 'Voce tocou {n} bolhas de escuta.' }
    }
  },
  fr: {
    practice: { flow: { arcade: 'Jouer a Image Quest', arcadeBody: 'Transformez les mots en scenes visuelles.' } },
    games: {
      imageQuest: { title: 'Image Quest visuel', sub: 'Associez une scene claire au bon mot.', meta: '{n}/{total} - {source}', prompt: 'Quel mot correspond a cette scene?', completeTitle: 'Image Quest termine', completeBody: 'Vous avez associe {n} indices visuels.' },
      memory: { title: 'Memoire avec emojis', sub: 'Associez mots, emojis et images.', meta: '{matches}/{total} groupes', clue: 'indice visuel' },
      soundPop: { title: 'Sound Pop ecoute', sub: 'Ecoutez puis touchez la bonne bulle.', meta: '{n}/{total} - {source}', prompt: 'Ecoutez puis touchez la bulle correspondante.', play: 'Lire le son', playing: 'Lecture...', completeTitle: 'Sound Pop termine', completeBody: 'Vous avez touche {n} bulles audio.' }
    }
  },
  it: {
    practice: { flow: { arcade: 'Gioca Image Quest', arcadeBody: 'Trasforma le parole in scene visive.' } },
    games: {
      imageQuest: { title: 'Image Quest visiva', sub: 'Abbina una scena chiara alla parola giusta.', meta: '{n}/{total} - {source}', prompt: 'Quale parola corrisponde a questa scena?', completeTitle: 'Image Quest completata', completeBody: 'Hai abbinato {n} indizi visivi.' },
      memory: { title: 'Memoria con emoji', sub: 'Abbina parole con indizi emoji e immagini.', meta: '{matches}/{total} gruppi', clue: 'indizio visivo' },
      soundPop: { title: 'Sound Pop ascolto', sub: 'Ascolta e tocca la bolla corretta.', meta: '{n}/{total} - {source}', prompt: 'Ascolta e tocca la bolla corrispondente.', play: 'Riproduci suono', playing: 'Riproduzione...', completeTitle: 'Sound Pop completato', completeBody: 'Hai toccato {n} bolle di ascolto.' }
    }
  },
  de: {
    practice: { flow: { arcade: 'Image Quest spielen', arcadeBody: 'Mach Wortabruf zu visuellen Spielrunden.' } },
    games: {
      imageQuest: { title: 'Visuelle Image Quest', sub: 'Ordne eine klare Szene dem richtigen Wort zu.', meta: '{n}/{total} - {source}', prompt: 'Welches Wort passt zu dieser Szene?', completeTitle: 'Image Quest beendet', completeBody: 'Du hast {n} Bildhinweise zugeordnet.' },
      memory: { title: 'Emoji-Memory', sub: 'Ordne Worter, Emojis und Bilder zu.', meta: '{matches}/{total} Gruppen', clue: 'Bildhinweis' },
      soundPop: { title: 'Sound Pop Horen', sub: 'Hore zu und tippe die richtige Blase an.', meta: '{n}/{total} - {source}', prompt: 'Hore zu und tippe die passende Blase an.', play: 'Ton abspielen', playing: 'Wird abgespielt...', completeTitle: 'Sound Pop beendet', completeBody: 'Du hast {n} Horblasen getroffen.' }
    }
  },
  ja: {
    practice: { flow: { arcade: 'Image Questで遊ぶ', arcadeBody: '単語を視覚ゲームで思い出します。' } },
    games: {
      imageQuest: { title: 'ビジュアルImage Quest', sub: '場面に合う単語を選びます。', meta: '{n}/{total} - {source}', prompt: 'この場面に合う単語は?', completeTitle: 'Image Quest完了', completeBody: '{n}個の視覚ヒントを合わせました。' },
      memory: { title: '絵文字メモリー', sub: '単語を絵文字と画像のヒントに合わせます。', meta: '{matches}/{total}組', clue: '視覚ヒント' },
      soundPop: { title: 'サウンドポップ', sub: '聞いて、合うバブルをタップします。', meta: '{n}/{total} - {source}', prompt: '聞いて、合うバブルをタップしましょう。', play: '音を再生', playing: '再生中...', completeTitle: 'サウンドポップ完了', completeBody: '{n}個のリスニングバブルをタップしました。' }
    }
  },
  zh: {
    practice: { flow: { arcade: '玩Image Quest', arcadeBody: '用视觉游戏记住词语。' } },
    games: {
      imageQuest: { title: '视觉Image Quest', sub: '把清晰场景和正确词语配起来。', meta: '{n}/{total} - {source}', prompt: '哪个词符合这个场景?', completeTitle: 'Image Quest完成', completeBody: '你完成了{n}个视觉线索。' },
      memory: { title: '表情记忆配对', sub: '用表情和图片线索连接词语。', meta: '{matches}/{total}组', clue: '视觉线索' },
      soundPop: { title: '声音泡泡', sub: '先听音频,再点正确泡泡。', meta: '{n}/{total} - {source}', prompt: '听一听,再点匹配的泡泡。', play: '播放声音', playing: '播放中...', completeTitle: '声音泡泡完成', completeBody: '你点中了{n}个听力泡泡。' }
    }
  },
  ko: {
    practice: { flow: { arcade: 'Image Quest 플레이', arcadeBody: '단어를 시각 게임으로 떠올려요.' } },
    games: {
      imageQuest: { title: '비주얼 Image Quest', sub: '장면에 맞는 단어를 고르세요.', meta: '{n}/{total} - {source}', prompt: '이 장면에 맞는 단어는?', completeTitle: 'Image Quest 완료', completeBody: '{n}개의 시각 단서를 맞췄습니다.' },
      memory: { title: '이모지 메모리 매치', sub: '단어를 이모지와 이미지 단서에 연결합니다.', meta: '{matches}/{total}묶음', clue: '시각 단서' },
      soundPop: { title: '사운드 팝', sub: '듣고 맞는 버블을 탭하세요.', meta: '{n}/{total} - {source}', prompt: '듣고 맞는 버블을 터치하세요.', play: '소리 재생', playing: '재생 중...', completeTitle: '사운드 팝 완료', completeBody: '{n}개의 듣기 버블을 맞췄습니다.' }
    }
  },
  ar: {
    practice: { flow: { arcade: 'العب Image Quest', arcadeBody: 'حوّل الكلمات إلى مشاهد بصرية.' } },
    games: {
      imageQuest: { title: 'تحدي الصور', sub: 'طابق المشهد الواضح مع الكلمة الصحيحة.', meta: '{n}/{total} - {source}', prompt: 'أي كلمة تناسب هذا المشهد؟', completeTitle: 'اكتمل تحدي الصور', completeBody: 'طابقت {n} تلميحات بصرية.' },
      memory: { title: 'ذاكرة الرموز التعبيرية', sub: 'طابق الكلمات مع تلميحات الرموز والصور.', meta: '{matches}/{total} مجموعات', clue: 'تلميح بصري' },
      soundPop: { title: 'فقاعات الصوت', sub: 'استمع ثم اضغط الفقاعة الصحيحة.', meta: '{n}/{total} - {source}', prompt: 'استمع ثم اضغط الفقاعة المطابقة.', play: 'تشغيل الصوت', playing: 'يتم التشغيل...', completeTitle: 'اكتملت فقاعات الصوت', completeBody: 'ضغطت {n} فقاعات استماع.' }
    }
  },
  hi: {
    practice: { flow: { arcade: 'Image Quest khelein', arcadeBody: 'Shabdon ko visual arcade abhyas banayen.' } },
    games: {
      imageQuest: { title: 'Image Quest drishya', sub: 'Saaf scene ko sahi shabd se milayen.', meta: '{n}/{total} - {source}', prompt: 'Is scene se kaunsa shabd milta hai?', completeTitle: 'Image Quest poora', completeBody: 'Aapne {n} visual clues milaye.' },
      memory: { title: 'Emoji Memory Match Hindi', sub: 'Shabdon ko emoji aur image sanket se milayen.', meta: '{matches}/{total} samooh', clue: 'visual sanket' },
      soundPop: { title: 'Sound Pop suno', sub: 'Suno, phir sahi bubble tap karo.', meta: '{n}/{total} - {source}', prompt: 'Suno aur matching bubble tap karo.', play: 'Sound bajao', playing: 'Baj raha hai...', completeTitle: 'Sound Pop poora', completeBody: 'Aapne {n} listening bubbles tap kiye.' }
    }
  },
  nl: {
    practice: { flow: { arcade: 'Speel Image Quest', arcadeBody: 'Maak woorden visueel in de arcade.' } },
    games: {
      imageQuest: { title: 'Visuele Image Quest', sub: 'Koppel een duidelijke scene aan het juiste woord.', meta: '{n}/{total} - {source}', prompt: 'Welk woord past bij deze scene?', completeTitle: 'Image Quest klaar', completeBody: 'Je koppelde {n} visuele hints.' },
      memory: { title: 'Emoji Memory Match NL', sub: 'Koppel woorden aan emoji- en beeldhints.', meta: '{matches}/{total} groepen', clue: 'visuele hint' },
      soundPop: { title: 'Sound Pop luisteren', sub: 'Luister en tik de juiste bubbel.', meta: '{n}/{total} - {source}', prompt: 'Luister en tik de passende bubbel.', play: 'Speel geluid', playing: 'Speelt...', completeTitle: 'Sound Pop klaar', completeBody: 'Je tikte {n} luisterbubbels.' }
    }
  },
  pl: {
    practice: { flow: { arcade: 'Graj w Image Quest', arcadeBody: 'Zmien slowa w wizualna gre.' } },
    games: {
      imageQuest: { title: 'Wizualny Image Quest', sub: 'Polacz scene z wlasciwym slowem.', meta: '{n}/{total} - {source}', prompt: 'Ktore slowo pasuje do tej sceny?', completeTitle: 'Image Quest zakonczony', completeBody: 'Dopasowano {n} wskazowek wizualnych.' },
      memory: { title: 'Emoji Memory Match PL', sub: 'Lacz slowa z emoji i obrazami.', meta: '{matches}/{total} zestawow', clue: 'wskazowka wizualna' },
      soundPop: { title: 'Sound Pop sluchanie', sub: 'Posluchaj i dotknij dobra banke.', meta: '{n}/{total} - {source}', prompt: 'Posluchaj i dotknij pasujaca banke.', play: 'Odtworz dzwiek', playing: 'Odtwarzanie...', completeTitle: 'Sound Pop zakonczony', completeBody: 'Trafiono {n} baniek sluchania.' }
    }
  },
  tr: {
    practice: { flow: { arcade: 'Image Quest oyna', arcadeBody: 'Kelimeleri gorsel arcade turuna cevir.' } },
    games: {
      imageQuest: { title: 'Gorsel Image Quest', sub: 'Net sahneyi dogru kelimeyle eslestir.', meta: '{n}/{total} - {source}', prompt: 'Bu sahneye hangi kelime uyar?', completeTitle: 'Image Quest tamamlandi', completeBody: '{n} gorsel ipucu eslestirdin.' },
      memory: { title: 'Emoji Hafiza Eslesme', sub: 'Kelimeleri emoji ve gorsel ipuclarla eslestir.', meta: '{matches}/{total} grup', clue: 'gorsel ipucu' },
      soundPop: { title: 'Sound Pop dinleme', sub: 'Dinle ve dogru baloncuga dokun.', meta: '{n}/{total} - {source}', prompt: 'Dinle, sonra uygun baloncuga dokun.', play: 'Sesi cal', playing: 'Caliyor...', completeTitle: 'Sound Pop tamamlandi', completeBody: '{n} dinleme baloncugu patlattin.' }
    }
  },
  id: {
    practice: { flow: { arcade: 'Main Image Quest', arcadeBody: 'Ubah kata menjadi arcade visual.' } },
    games: {
      imageQuest: { title: 'Image Quest visual', sub: 'Cocokkan adegan jelas dengan kata yang tepat.', meta: '{n}/{total} - {source}', prompt: 'Kata mana yang cocok dengan adegan ini?', completeTitle: 'Image Quest selesai', completeBody: 'Kamu mencocokkan {n} petunjuk visual.' },
      memory: { title: 'Memory Emoji', sub: 'Cocokkan kata dengan petunjuk emoji dan gambar.', meta: '{matches}/{total} kelompok', clue: 'petunjuk visual' },
      soundPop: { title: 'Sound Pop dengar', sub: 'Dengarkan lalu ketuk gelembung yang benar.', meta: '{n}/{total} - {source}', prompt: 'Dengarkan, lalu ketuk gelembung yang cocok.', play: 'Putar suara', playing: 'Memutar...', completeTitle: 'Sound Pop selesai', completeBody: 'Kamu mengetuk {n} gelembung dengar.' }
    }
  },
  ru: {
    practice: { flow: { arcade: 'Играть в Image Quest', arcadeBody: 'Превратите слова в визуальную игру.' } },
    games: {
      imageQuest: { title: 'Визуальный Image Quest', sub: 'Соотнесите сцену с правильным словом.', meta: '{n}/{total} - {source}', prompt: 'Какое слово подходит к этой сцене?', completeTitle: 'Image Quest завершен', completeBody: 'Вы сопоставили {n} визуальных подсказок.' },
      memory: { title: 'Emoji Memory Match RU', sub: 'Соединяйте слова с emoji и картинками.', meta: '{matches}/{total} наборов', clue: 'визуальная подсказка' },
      soundPop: { title: 'Sound Pop аудирование', sub: 'Слушайте и нажимайте правильный пузырь.', meta: '{n}/{total} - {source}', prompt: 'Послушайте и нажмите подходящий пузырь.', play: 'Воспроизвести звук', playing: 'Воспроизведение...', completeTitle: 'Sound Pop завершен', completeBody: 'Вы нажали {n} пузырей аудирования.' }
    }
  }
};

const navOverrides = {
  es: { today: 'Hoy', talk: 'Hablar', practice: 'Práctica', games: 'Juegos', vocab: 'Vocabulario', you: 'Tú', talkVoice: 'Habla con tu tutor', home: 'Inicio', chat: 'Chat', voice2: 'En vivo', story: 'Historia', cafe: 'Café', karaoke: 'Karaoke', mirror: 'Espejo', leagues: 'Ligas', plan: 'Plan', progress: 'Progreso', settings: 'Ajustes', new: 'NUEVO', more: 'Más' },
  pt: { today: 'Hoje', talk: 'Falar', practice: 'Prática', games: 'Jogos', vocab: 'Vocabulário', you: 'Você', talkVoice: 'Fale com seu tutor', home: 'Início', chat: 'Chat', voice2: 'Ao vivo', story: 'História', cafe: 'Café', karaoke: 'Karaokê', mirror: 'Espelho', leagues: 'Ligas', plan: 'Plano', progress: 'Progresso', settings: 'Ajustes', new: 'NOVO', more: 'Mais' },
  fr: { today: 'Aujourd’hui', talk: 'Parler', practice: 'Pratique', games: 'Jeux', vocab: 'Vocabulaire', you: 'Vous', talkVoice: 'Parler avec votre tuteur', home: 'Accueil', chat: 'Chat', voice2: 'Live', story: 'Histoire', cafe: 'Café', karaoke: 'Karaoké', mirror: 'Miroir', leagues: 'Ligues', plan: 'Plan', progress: 'Progrès', settings: 'Réglages', new: 'NOUVEAU', more: 'Plus' },
  it: { today: 'Oggi', talk: 'Parla', practice: 'Pratica', games: 'Giochi', vocab: 'Vocabolario', you: 'Tu', talkVoice: 'Parla con il tuo tutor', home: 'Home', chat: 'Chat', voice2: 'Live', story: 'Storia', cafe: 'Cafe', karaoke: 'Karaoke', mirror: 'Specchio', leagues: 'Leghe', plan: 'Piano', progress: 'Progressi', settings: 'Impostazioni', new: 'NUOVO', more: 'Altro' },
  de: { today: 'Heute', talk: 'Sprechen', practice: 'Üben', games: 'Spiele', vocab: 'Wortschatz', you: 'Du', talkVoice: 'Mit deinem Tutor sprechen', home: 'Start', chat: 'Chat', voice2: 'Live', story: 'Geschichte', cafe: 'Café', karaoke: 'Karaoke', mirror: 'Spiegel', leagues: 'Ligen', plan: 'Plan', progress: 'Fortschritt', settings: 'Einstellungen', new: 'NEU', more: 'Mehr' },
  ja: { today: '今日', talk: '話す', practice: '練習', games: 'ゲーム', vocab: '単語', you: 'あなた', talkVoice: 'チューターと話す', home: 'ホーム', chat: 'チャット', voice2: 'ライブ', story: 'ストーリー', cafe: 'カフェ', karaoke: 'カラオケ', mirror: 'ミラー', leagues: 'リーグ', plan: 'プラン', progress: '進捗', settings: '設定', new: '新着', more: 'もっと' },
  zh: { today: '今天', talk: '开口说', practice: '练习', games: '游戏', vocab: '词汇', you: '你', talkVoice: '和你的导师说话', home: '首页', chat: '聊天', voice2: '实时', story: '故事', cafe: '咖啡馆', karaoke: '卡拉OK', mirror: '发音镜子', leagues: '联赛', plan: '计划', progress: '进度', settings: '设置', new: '新', more: '更多' },
  ko: { today: '오늘', talk: '말하기', practice: '연습', games: '게임', vocab: '단어', you: '나', talkVoice: '튜터와 말하기', home: '홈', chat: '채팅', voice2: '라이브', story: '스토리', cafe: '카페', karaoke: '노래방', mirror: '미러', leagues: '리그', plan: '계획', progress: '진도', settings: '설정', new: '새로운', more: '더보기' },
  ar: { today: 'اليوم', talk: 'تحدث', practice: 'تدريب', games: 'ألعاب', vocab: 'مفردات', you: 'أنت', talkVoice: 'تحدث إلى معلّمك', home: 'الرئيسية', chat: 'دردشة', voice2: 'مباشر', story: 'قصة', cafe: 'مقهى', karaoke: 'كاريوكي', mirror: 'مرآة', leagues: 'دوريات', plan: 'خطة', progress: 'تقدم', settings: 'إعدادات', new: 'جديد', more: 'المزيد' }
};

const overrides = {
  es: {
    practice: {
      title: 'Estudio de práctica', sub: 'Elige una sesión enfocada. Contexto real, tu nivel, tu ritmo.', recommended: 'Siguiente recomendado', recommendedBody: 'Empieza con una mezcla de 4 pasos: escucha, recuerda, habla y guarda.', startMixed: 'Empezar mezcla', studioHint: 'Cambia de modo cuando quieras.',
      focus: { listening: 'Escucha', speaking: 'Habla', vocab: 'Vocab', interleaving: 'Práctica mixta' },
      mixed: { title: 'Práctica mixta', sub: 'Escucha, elige, habla y guarda palabras en una ronda adaptativa.', loading: 'Creando tu ronda mixta...', listen: 'Escucha', choice: 'Elige', speak: 'Habla', save: 'Guarda', play: 'Reproducir audio', gotIt: 'Lo tengo', record: 'Grabar', stop: 'Parar', saveWord: 'Guardar palabra', saved: 'Guardado', next: 'Siguiente paso', completeTitle: 'Ronda de estudio completa', completeBody: 'Terminaste {n} repeticiones mezcladas.', tryAgain: 'Otra mezcla', back: 'Volver al estudio', fallback: 'Usando práctica inicial mientras la IA prepara más.', score: 'puntos', promptListen: 'Reproduce el audio y piensa el significado.', promptChoice: 'Elige la mejor respuesta.', promptSpeak: 'Di la frase en voz alta.', promptSave: 'Guarda esta palabra útil en tu lista de vocabulario.' }
    },
    games: { sourceAi: 'IA', generating: 'Creando una ronda nueva...', fallbackRound: 'Ronda inicial cargada.', memory: { meta: '{matches}/{total} parejas' }, context: { title: 'Mision contexto', sub: 'Usa pistas de contexto para elegir la frase correcta.', prompt: 'Usa la pista de la frase.', completeTitle: 'Mision contexto completa', completeBody: 'Resolviste {n} pistas.' }, listening: { title: 'Escucha y une', sub: 'Escucha la frase y elige su significado.', prompt: 'Escucha y une', play: 'Reproducir audio', playing: 'Reproduciendo...', completeTitle: 'Ronda de escucha completa', completeBody: 'Uniste {n} pistas de escucha.' } },
    vocab: { smartEyebrow: 'Repaso inteligente', smartSubtitle: 'Repasa con tarjetas, huecos, escucha y habla.', modeLabel: 'Modo de repaso', mode: { card: 'Tarjeta', cloze: 'Hueco', listen: 'Escucha', speak: 'Habla' }, clozePrompt: 'Escribe la palabra que falta.', clozePlaceholder: 'Palabra faltante', listenPrompt: 'Escucha y elige la palabra que oiste.', listenPlay: 'Reproducir audio', speakPrompt: 'Dilo en voz alta y recibe feedback de pronunciacion.', speakStop: 'Parar', speakRecord: 'Grabar', speakSkip: 'Repasar como tarjeta', correctAnswer: 'Respuesta', reviewSaveFailed: 'No se pudo guardar el repaso. Intenta otra vez.', loadFailedTitle: 'No pudimos cargar tu mazo', loadFailedBody: 'Revisa tu conexión e inténtalo de nuevo.' }
  },
  pt: {
    practice: { title: 'Estudio de pratica', sub: 'Escolha uma sessao focada. Contexto real, seu nivel, seu ritmo.', recommended: 'Proximo recomendado', recommendedBody: 'Comece com uma mistura de 4 passos: ouvir, lembrar, falar e salvar.', startMixed: 'Iniciar mistura', focus: { listening: 'Escuta', speaking: 'Fala', vocab: 'Vocabulario', interleaving: 'Revisao mista' }, mixed: { title: 'Pratica mista', sub: 'Ouça, escolha, fale e salve palavras em uma rodada adaptativa.', loading: 'Montando sua rodada mista...', play: 'Reproduzir audio', gotIt: 'Entendi', record: 'Gravar', stop: 'Parar', saveWord: 'Salvar palavra', saved: 'Salvo', next: 'Proximo passo', completeTitle: 'Rodada completa', completeBody: 'Voce terminou {n} repeticoes intercaladas.', tryAgain: 'Outra mistura', back: 'Voltar ao estudio', fallback: 'Usando pratica inicial enquanto a IA prepara mais.', score: 'pontos' } },
    games: { generating: 'Criando uma rodada nova...', fallbackRound: 'Rodada inicial carregada.', context: { title: 'Missao contexto', sub: 'Use pistas de contexto para escolher a frase certa.', prompt: 'Use a pista da frase.', completeTitle: 'Missao contexto completa', completeBody: 'Voce resolveu {n} pistas.' }, listening: { title: 'Escuta e combina', sub: 'Ouça a frase e combine o significado.', prompt: 'Ouça e combine', play: 'Reproduzir audio', playing: 'Reproduzindo...', completeTitle: 'Rodada de escuta completa', completeBody: 'Voce combinou {n} pistas de escuta.' } },
    vocab: { smartEyebrow: 'Revisao inteligente', smartSubtitle: 'Revise com cartoes, lacunas, escuta e fala.', modeLabel: 'Modo de revisao', mode: { card: 'Cartao', cloze: 'Lacuna', listen: 'Ouvir', speak: 'Falar' }, clozePrompt: 'Digite a palavra que falta.', clozePlaceholder: 'Palavra faltante', listenPrompt: 'Ouça e escolha a palavra que ouviu.', listenPlay: 'Reproduzir audio', speakPrompt: 'Fale em voz alta e receba feedback de pronuncia.', speakStop: 'Parar', speakRecord: 'Gravar', speakSkip: 'Revisar como cartao', correctAnswer: 'Resposta', reviewSaveFailed: 'Nao foi possivel salvar a revisao. Tente de novo.' }
  },
  fr: {
    practice: { title: 'Studio de pratique', sub: 'Choisissez une session ciblee. Contexte reel, votre niveau, votre rythme.', recommended: 'Prochaine recommandation', startMixed: 'Lancer le mix', focus: { listening: 'Ecoute', speaking: 'Expression', vocab: 'Vocab', interleaving: 'Revision mixte' }, mixed: { title: 'Pratique mixte', sub: 'Ecouter, choisir, parler et sauvegarder en une ronde adaptative.', loading: 'Preparation de votre ronde mixte...', play: 'Lire audio', gotIt: 'Compris', record: 'Enregistrer', stop: 'Arreter', saveWord: 'Sauver le mot', saved: 'Sauve', next: 'Etape suivante', completeTitle: 'Ronde terminee', completeBody: 'Vous avez termine {n} repetitions intercalees.', tryAgain: 'Autre mix', back: 'Retour au studio', score: 'score' } },
    games: { generating: 'Creation d une nouvelle ronde...', context: { title: 'Quete contexte', sub: 'Utilisez le contexte pour choisir la bonne phrase.', prompt: 'Utilisez l indice de la phrase.', completeTitle: 'Quete contexte terminee', completeBody: 'Vous avez resolu {n} indices.' }, listening: { title: 'Ecoute associee', sub: 'Ecoutez la phrase puis associez le sens.', prompt: 'Ecoutez et associez', play: 'Lire audio', playing: 'Lecture...', completeTitle: 'Ronde d ecoute terminee', completeBody: 'Vous avez associe {n} indices audio.' } },
    vocab: { smartEyebrow: 'Revision intelligente', smartSubtitle: 'Revisez avec cartes, trous, ecoute et parole.', modeLabel: 'Mode de revision', mode: { card: 'Carte', cloze: 'Trou', listen: 'Ecouter', speak: 'Parler' }, clozePrompt: 'Tapez le mot manquant.', clozePlaceholder: 'Mot manquant', listenPrompt: 'Ecoutez et choisissez le mot entendu.', listenPlay: 'Lire audio', speakPrompt: 'Dites-le a voix haute et recevez un retour.', speakStop: 'Arreter', speakRecord: 'Enregistrer', speakSkip: 'Revoir en carte', correctAnswer: 'Reponse', reviewSaveFailed: 'Impossible de sauvegarder. Reessayez.' }
  },
  it: {
    practice: { title: 'Studio di pratica', sub: 'Scegli una sessione mirata. Contesto reale, il tuo livello, il tuo ritmo.', recommended: 'Prossimo consigliato', startMixed: 'Avvia mix', focus: { listening: 'Ascolto', speaking: 'Parlato', vocab: 'Vocab', interleaving: 'Ripassi misti' }, mixed: { title: 'Pratica mista', sub: 'Ascolta, scegli, parla e salva parole in un round adattivo.', loading: 'Creo il tuo round misto...', play: 'Riproduci audio', gotIt: 'Capito', record: 'Registra', stop: 'Stop', saveWord: 'Salva parola', saved: 'Salvato', next: 'Prossimo passo', completeTitle: 'Round completato', completeBody: 'Hai completato {n} ripassi alternati.', tryAgain: 'Altro mix', back: 'Torna allo studio', score: 'punti' } },
    games: { generating: 'Creo un nuovo round...', context: { title: 'Missione contesto', sub: 'Usa il contesto per scegliere la frase giusta.', prompt: 'Usa l indizio della frase.', completeTitle: 'Missione contesto completata', completeBody: 'Hai risolto {n} indizi.' }, listening: { title: 'Ascolto match', sub: 'Ascolta la frase e abbina il significato.', prompt: 'Ascolta e abbina', play: 'Riproduci audio', playing: 'Riproduzione...', completeTitle: 'Round ascolto completato', completeBody: 'Hai abbinato {n} indizi audio.' } },
    vocab: { smartEyebrow: 'Ripasso intelligente', smartSubtitle: 'Ripassa con carte, cloze, ascolto e parlato.', modeLabel: 'Modalita ripasso', mode: { card: 'Carta', cloze: 'Cloze', listen: 'Ascolta', speak: 'Parla' }, clozePrompt: 'Scrivi la parola mancante.', clozePlaceholder: 'Parola mancante', listenPrompt: 'Ascolta e scegli la parola sentita.', listenPlay: 'Riproduci audio', speakPrompt: 'Dilla ad alta voce e ricevi feedback.', speakStop: 'Stop', speakRecord: 'Registra', speakSkip: 'Ripassa come carta', correctAnswer: 'Risposta', reviewSaveFailed: 'Impossibile salvare. Riprova.' }
  },
  de: {
    practice: { title: 'Ubungstudio', sub: 'Wahle eine fokussierte Sitzung. Echter Kontext, dein Niveau, dein Tempo.', recommended: 'Als Nachstes empfohlen', startMixed: 'Mix starten', focus: { listening: 'Horen', speaking: 'Sprechen', vocab: 'Wortschatz', interleaving: 'Gemischte Wiederholung' }, mixed: { title: 'Gemischte Ubung', loading: 'Deine gemischte Runde wird erstellt...', play: 'Audio abspielen', record: 'Aufnehmen', stop: 'Stoppen', saveWord: 'Wort speichern', saved: 'Gespeichert', next: 'Nachster Schritt', completeTitle: 'Studiorunde abgeschlossen', completeBody: 'Du hast {n} gemischte Wiederholungen geschafft.', back: 'Zuruck zum Studio', score: 'Punkte' } },
    games: { context: { title: 'Kontext-Quest', sub: 'Nutze Kontext, um die richtige Phrase zu wahlen.', prompt: 'Nutze den Satzhinweis.', completeTitle: 'Kontext-Quest beendet', completeBody: 'Du hast {n} Hinweise gelost.' }, listening: { title: 'Horen & Zuordnen', sub: 'Hore den Satz und ordne die Bedeutung zu.', prompt: 'Horen und zuordnen', play: 'Audio abspielen', playing: 'Spielt...', completeTitle: 'Horrunde beendet', completeBody: 'Du hast {n} Horhinweise zugeordnet.' } },
    vocab: { smartEyebrow: 'Intelligente Wiederholung', smartSubtitle: 'Wiederhole mit Karten, Lucken, Horen und Sprechen.', modeLabel: 'Wiederholungsmodus', mode: { card: 'Karte', cloze: 'Lucke', listen: 'Horen', speak: 'Sprechen' }, clozePrompt: 'Tippe das fehlende Wort.', clozePlaceholder: 'Fehlendes Wort', listenPrompt: 'Hore zu und wahle das Wort.', listenPlay: 'Audio abspielen', speakPrompt: 'Sprich es laut und erhalte Aussprachefeedback.', speakStop: 'Stoppen', speakRecord: 'Aufnehmen', speakSkip: 'Als Karte wiederholen', correctAnswer: 'Antwort', reviewSaveFailed: 'Wiederholung konnte nicht gespeichert werden.' }
  },
  ja: {
    practice: { title: '練習スタジオ', sub: '目的別の練習を選びます。実用的な文脈で進めます。', recommended: 'おすすめ', startMixed: 'ミックス開始', focus: { listening: 'リスニング', speaking: 'スピーキング', vocab: '単語', interleaving: 'ミックス復習' }, mixed: { title: 'ミックス練習', loading: 'ミックスラウンドを作成中...', play: '音声再生', record: '録音', stop: '停止', saveWord: '単語を保存', saved: '保存済み', next: '次のステップ', completeTitle: 'スタジオラウンド完了', completeBody: '{n}回のミックス復習が完了しました。', back: 'スタジオへ戻る', score: 'スコア' } },
    games: { context: { title: '文脈クエスト', sub: '文脈を手がかりに正しい表現を選びます。', prompt: '文の手がかりを使いましょう。', completeTitle: '文脈クエスト完了', completeBody: '{n}個の手がかりを解きました。' }, listening: { title: 'リスニングマッチ', sub: '文を聞いて意味を選びます。', prompt: '聞いて合わせる', play: '音声再生', playing: '再生中...', completeTitle: 'リスニング完了', completeBody: '{n}個の音声問題を解きました。' } },
    vocab: { smartEyebrow: 'スマート復習', smartSubtitle: 'カード、穴埋め、リスニング、発音で復習します。', modeLabel: '復習モード', mode: { card: 'カード', cloze: '穴埋め', listen: '聞く', speak: '話す' }, clozePrompt: '足りない単語を入力してください。', clozePlaceholder: '足りない単語', listenPrompt: '聞こえた単語を選びます。', listenPlay: '音声再生', speakPrompt: '声に出して発音フィードバックを受けます。', speakStop: '停止', speakRecord: '録音', speakSkip: 'カードで復習', correctAnswer: '答え', reviewSaveFailed: '復習を保存できませんでした。' }
  },
  zh: {
    practice: { title: '练习工作室', sub: '选择一个专注练习。真实语境，适合你的节奏。', recommended: '推荐下一步', startMixed: '开始混合', focus: { listening: '听力', speaking: '口语', vocab: '词汇', interleaving: '混合复习' }, mixed: { title: '混合练习', loading: '正在生成混合练习...', play: '播放音频', record: '录音', stop: '停止', saveWord: '保存单词', saved: '已保存', next: '下一步', completeTitle: '练习完成', completeBody: '你完成了 {n} 个混合复习。', back: '回到工作室', score: '分数' } },
    games: { context: { title: '语境任务', sub: '根据上下文选择正确短语。', prompt: '使用句子线索。', completeTitle: '语境任务完成', completeBody: '你完成了 {n} 个线索。' }, listening: { title: '听力匹配', sub: '听句子并匹配意思。', prompt: '听并匹配', play: '播放音频', playing: '播放中...', completeTitle: '听力完成', completeBody: '你匹配了 {n} 个听力题。' } },
    vocab: { smartEyebrow: '智能复习', smartSubtitle: '用卡片、填空、听力和口语复习。', modeLabel: '复习模式', mode: { card: '卡片', cloze: '填空', listen: '听', speak: '说' }, clozePrompt: '输入缺少的词。', clozePlaceholder: '缺少的词', listenPrompt: '听音频并选择听到的词。', listenPlay: '播放音频', speakPrompt: '大声说并获得发音反馈。', speakStop: '停止', speakRecord: '录音', speakSkip: '用卡片复习', correctAnswer: '答案', reviewSaveFailed: '无法保存复习，请重试。' }
  },
  ko: {
    practice: { title: '연습 스튜디오', sub: '집중 세션을 고르세요. 실제 문맥에 맞춰 연습합니다.', recommended: '추천 다음 단계', startMixed: '믹스 시작', focus: { listening: '듣기', speaking: '말하기', vocab: '단어', interleaving: '혼합 복습' }, mixed: { title: '혼합 연습', loading: '혼합 라운드를 만드는 중...', play: '오디오 재생', record: '녹음', stop: '정지', saveWord: '단어 저장', saved: '저장됨', next: '다음 단계', completeTitle: '스튜디오 라운드 완료', completeBody: '{n}개의 혼합 복습을 끝냈습니다.', back: '스튜디오로', score: '점수' } },
    games: { context: { title: '문맥 퀘스트', sub: '문맥 단서로 맞는 표현을 고릅니다.', prompt: '문장 단서를 사용하세요.', completeTitle: '문맥 퀘스트 완료', completeBody: '{n}개의 단서를 풀었습니다.' }, listening: { title: '듣기 매치', sub: '문장을 듣고 뜻을 맞춥니다.', prompt: '듣고 맞추기', play: '오디오 재생', playing: '재생 중...', completeTitle: '듣기 라운드 완료', completeBody: '{n}개의 듣기 문제를 맞췄습니다.' } },
    vocab: { smartEyebrow: '스마트 복습', smartSubtitle: '카드, 빈칸, 듣기, 말하기로 복습합니다.', modeLabel: '복습 모드', mode: { card: '카드', cloze: '빈칸', listen: '듣기', speak: '말하기' }, clozePrompt: '빠진 단어를 입력하세요.', clozePlaceholder: '빠진 단어', listenPrompt: '듣고 들은 단어를 고르세요.', listenPlay: '오디오 재생', speakPrompt: '소리 내어 말하고 발음 피드백을 받으세요.', speakStop: '정지', speakRecord: '녹음', speakSkip: '카드로 복습', correctAnswer: '정답', reviewSaveFailed: '복습을 저장하지 못했습니다.' }
  },
  ar: {
    practice: { title: 'استوديو التدريب', sub: 'اختر جلسة مركزة بسياق حقيقي يناسب مستواك.', recommended: 'الخطوة المقترحة', startMixed: 'ابدأ المزيج', focus: { listening: 'استماع', speaking: 'تحدث', vocab: 'مفردات', interleaving: 'مراجعة مختلطة' }, mixed: { title: 'تدريب مختلط', loading: 'نبني جولتك المختلطة...', play: 'تشغيل الصوت', record: 'تسجيل', stop: 'ايقاف', saveWord: 'حفظ الكلمة', saved: 'تم الحفظ', next: 'الخطوة التالية', completeTitle: 'اكتملت جولة الاستوديو', completeBody: 'انهيت {n} مراجعات مختلطة.', back: 'العودة للاستوديو', score: 'النقاط' } },
    games: { context: { title: 'مهمة السياق', sub: 'استخدم السياق لاختيار العبارة الصحيحة.', prompt: 'استخدم تلميح الجملة.', completeTitle: 'اكتملت مهمة السياق', completeBody: 'حللت {n} تلميحات.' }, listening: { title: 'مطابقة الاستماع', sub: 'استمع للجملة ثم طابق معناها.', prompt: 'استمع وطابق', play: 'تشغيل الصوت', playing: 'يتم التشغيل...', completeTitle: 'اكتملت جولة الاستماع', completeBody: 'طابقت {n} تلميحات صوتية.' } },
    vocab: { smartEyebrow: 'مراجعة ذكية', smartSubtitle: 'راجع بالبطاقات والفراغات والاستماع والتحدث.', modeLabel: 'نمط المراجعة', mode: { card: 'بطاقة', cloze: 'فراغ', listen: 'استمع', speak: 'تحدث' }, clozePrompt: 'اكتب الكلمة الناقصة.', clozePlaceholder: 'الكلمة الناقصة', listenPrompt: 'استمع واختر الكلمة التي سمعتها.', listenPlay: 'تشغيل الصوت', speakPrompt: 'قلها بصوت عال واحصل على ملاحظات النطق.', speakStop: 'ايقاف', speakRecord: 'تسجيل', speakSkip: 'راجع كبطاقة', correctAnswer: 'الاجابة', reviewSaveFailed: 'تعذر حفظ المراجعة. حاول مرة اخرى.' }
  }
};

const learningFeedbackOverrides = {
  es: {
    practice: { mixed: { goal: 'Meta', hiddenUntilAudio: 'El texto se desbloquea después de escuchar.', pronunciationCoach: 'Escucha, imita y graba. La puntuación y las palabras débiles cuentan para la pronunciación.', grammarCoach: 'Compara el error con la frase corregida y di la regla en voz alta.', travelCoach: 'Practícalo como una situación real de viaje: entiende, responde y guarda la frase útil.', workCoach: 'Responde como en una entrevista: claro, amable y bien estructurado.', listeningCoach: 'Escucha antes de leer. El progreso debe mostrar escucha real, no adivinanza por texto.', weakWords: 'Palabras débiles' } },
    games: { soundPop: { listenFirst: 'Primero reproduce el sonido; luego elige.' }, feedback: { correct: 'Buena asociación.', wrong: 'Respuesta correcta: {answer}', meaning: 'Significado', example: 'Ejemplo', hear: 'Escucharlo', match: 'Pareja fijada en la memoria.', tryAgain: 'Estudia la pista y sigue.', tryPair: 'Todavía no es pareja. Compara la palabra con la pista visual.' } }
  },
  pt: {
    practice: { mixed: { goal: 'Meta', hiddenUntilAudio: 'O texto aparece depois de ouvir.', pronunciationCoach: 'Ouça, imite e grave. A pontuação e as palavras fracas contam para pronúncia.', grammarCoach: 'Compare o erro com a correção e diga a regra em voz alta.', travelCoach: 'Treine como uma situação real de viagem: entenda, responda e salve a frase útil.', workCoach: 'Responda como em entrevista: claro, educado e bem organizado.', listeningCoach: 'Ouça antes de ler. O progresso precisa mostrar escuta real, não chute pelo texto.', weakWords: 'Palavras fracas' } },
    games: { soundPop: { listenFirst: 'Toque o som primeiro; depois escolha.' }, feedback: { correct: 'Boa associação.', wrong: 'Resposta correta: {answer}', meaning: 'Significado', example: 'Exemplo', hear: 'Ouvir', match: 'Par fixado na memória.', tryAgain: 'Observe a pista e continue.', tryPair: 'Ainda não é um par. Compare a palavra com a pista visual.' } }
  },
  fr: {
    practice: { mixed: { goal: 'Objectif', hiddenUntilAudio: 'Le texte se débloque après écoute.', pronunciationCoach: 'Écoutez, répétez puis enregistrez. Le score et les mots fragiles comptent pour la prononciation.', grammarCoach: 'Comparez l’erreur avec la correction et retenez la règle simple.', travelCoach: 'Jouez une vraie scène de voyage : comprendre, répondre, sauvegarder la phrase utile.', workCoach: 'Répondez comme en entretien : clair, poli et structuré.', listeningCoach: 'Écoutez avant de lire. Le progrès doit prouver l’écoute, pas la lecture seule.', weakWords: 'Mots fragiles' } },
    games: { soundPop: { listenFirst: 'Lancez le son d’abord, puis choisissez.' }, feedback: { correct: 'Bonne association.', wrong: 'Réponse correcte : {answer}', meaning: 'Sens', example: 'Exemple', hear: 'Écouter', match: 'Association ancrée en mémoire.', tryAgain: 'Observez l’indice, puis continuez.', tryPair: 'Pas encore une paire. Comparez le mot et l’indice visuel.' } }
  },
  it: {
    practice: { mixed: { goal: 'Obiettivo', hiddenUntilAudio: 'Il testo si sblocca dopo l’ascolto.', pronunciationCoach: 'Ascolta, imita e registra. Punteggio e parole deboli contano per la pronuncia.', grammarCoach: 'Confronta errore e correzione, poi nota la regola semplice.', travelCoach: 'Usalo come una scena di viaggio reale: capisci, rispondi e salva la frase utile.', workCoach: 'Rispondi come in un colloquio: chiaro, cortese e strutturato.', listeningCoach: 'Ascolta prima di leggere. Il progresso deve provare ascolto reale, non solo lettura.', weakWords: 'Parole deboli' } },
    games: { soundPop: { listenFirst: 'Riproduci prima il suono, poi scegli.' }, feedback: { correct: 'Buon abbinamento.', wrong: 'Risposta corretta: {answer}', meaning: 'Significato', example: 'Esempio', hear: 'Ascolta', match: 'Coppia fissata in memoria.', tryAgain: 'Studia l’indizio e continua.', tryPair: 'Non è ancora una coppia. Confronta parola e indizio visivo.' } }
  },
  de: {
    practice: { mixed: { goal: 'Ziel', hiddenUntilAudio: 'Der Text wird nach dem Hören sichtbar.', pronunciationCoach: 'Hör zu, sprich nach und nimm auf. Punktzahl und schwache Wörter zählen für Aussprache.', grammarCoach: 'Vergleiche Fehler und Korrektur und merke dir die kurze Regel.', travelCoach: 'Übe wie in einer echten Reiseszene: verstehen, antworten, nützliche Phrase speichern.', workCoach: 'Antworte wie im Gespräch: klar, höflich und strukturiert.', listeningCoach: 'Höre vor dem Lesen. Fortschritt zählt nur mit echtem Hörnachweis.', weakWords: 'Schwache Wörter' } },
    games: { soundPop: { listenFirst: 'Spiele zuerst den Ton ab, dann wähle.' }, feedback: { correct: 'Gute Zuordnung.', wrong: 'Richtige Antwort: {answer}', meaning: 'Bedeutung', example: 'Beispiel', hear: 'Anhören', match: 'Paar im Gedächtnis verankert.', tryAgain: 'Prüfe den Hinweis und mach weiter.', tryPair: 'Noch kein Paar. Vergleiche Wort und Bildhinweis.' } }
  },
  ja: {
    practice: { mixed: { goal: '目標', hiddenUntilAudio: '音声を聞くと文字が表示されます。', pronunciationCoach: '聞いてまねして録音します。スコアと苦手語が発音の進歩に反映されます。', grammarCoach: '間違いと修正文を比べ、短いルールを確認します。', travelCoach: '旅行場面として練習します。聞き取り、返答し、便利な表現を保存します。', workCoach: '面接のように、簡潔で丁寧に構成して答えます。', listeningCoach: '読む前に聞きます。文字の推測ではなく聞いた証拠で進歩を記録します。', weakWords: '苦手語' } },
    games: { soundPop: { listenFirst: '先に音を再生してから選びます。' }, feedback: { correct: 'よい一致です。', wrong: '正解: {answer}', meaning: '意味', example: '例', hear: '聞く', match: 'ペアを記憶に固定しました。', tryAgain: 'ヒントを見て続けましょう。', tryPair: 'まだペアではありません。単語と視覚ヒントを比べましょう。' } }
  },
  zh: {
    practice: { mixed: { goal: '目标', hiddenUntilAudio: '听完音频后文字才会显示。', pronunciationCoach: '先听、跟读、再录音。分数和薄弱词会计入口语进度。', grammarCoach: '对比错误句和修正句，记住一个简短规则。', travelCoach: '像真实旅行场景一样练习：听懂、回应、保存实用短语。', workCoach: '像面试一样回答：清楚、礼貌、有结构。', listeningCoach: '先听再读。进度要证明真实听力，不靠文字猜测。', weakWords: '薄弱词' } },
    games: { soundPop: { listenFirst: '先播放声音，然后选择。' }, feedback: { correct: '匹配得好。', wrong: '正确答案：{answer}', meaning: '意思', example: '例句', hear: '听一听', match: '配对已进入记忆。', tryAgain: '观察线索，然后继续。', tryPair: '还不是一组。比较单词和视觉线索。' } }
  },
  ko: {
    practice: { mixed: { goal: '목표', hiddenUntilAudio: '오디오를 들은 뒤 글이 열립니다.', pronunciationCoach: '듣고 따라 말한 뒤 녹음하세요. 점수와 약한 단어가 발음 진도에 반영됩니다.', grammarCoach: '틀린 문장과 고친 문장을 비교하고 짧은 규칙을 확인하세요.', travelCoach: '실제 여행 장면처럼 이해하고 답하고 유용한 표현을 저장하세요.', workCoach: '면접처럼 명확하고 공손하며 구조 있게 답하세요.', listeningCoach: '읽기 전에 먼저 들으세요. 글자 추측이 아니라 듣기 증거로 진도를 기록합니다.', weakWords: '약한 단어' } },
    games: { soundPop: { listenFirst: '먼저 소리를 재생한 다음 고르세요.' }, feedback: { correct: '잘 연결했어요.', wrong: '정답: {answer}', meaning: '뜻', example: '예문', hear: '듣기', match: '짝을 기억에 고정했어요.', tryAgain: '단서를 살펴보고 계속하세요.', tryPair: '아직 짝이 아니에요. 단어와 시각 단서를 비교하세요.' } }
  },
  ar: {
    practice: { mixed: { goal: 'الهدف', hiddenUntilAudio: 'يظهر النص بعد الاستماع.', pronunciationCoach: 'استمع وقلد ثم سجل. الدرجة والكلمات الضعيفة تحسب لتقدم النطق.', grammarCoach: 'قارن الخطأ بالتصحيح واحفظ قاعدة قصيرة.', travelCoach: 'تدرب كموقف سفر حقيقي: افهم، أجب، واحفظ العبارة المفيدة.', workCoach: 'أجب كأنك في مقابلة: بوضوح وأدب وتنظيم.', listeningCoach: 'استمع قبل القراءة. يجب أن يثبت التقدم أنك سمعت لا أنك خمنت من النص.', weakWords: 'كلمات ضعيفة' } },
    games: { soundPop: { listenFirst: 'شغل الصوت أولا، ثم اختر.' }, feedback: { correct: 'مطابقة جيدة.', wrong: 'الإجابة الصحيحة: {answer}', meaning: 'المعنى', example: 'مثال', hear: 'استمع', match: 'ثبت الزوج في الذاكرة.', tryAgain: 'ادرس التلميح ثم تابع.', tryPair: 'ليس زوجا بعد. قارن الكلمة بالتلميح البصري.' } }
  },
  hi: {
    practice: { mixed: { goal: 'Lakshya', hiddenUntilAudio: 'Audio sunne ke baad text khulega.', pronunciationCoach: 'Suno, shadow karo, phir record karo. Score aur weak shabd pronunciation progress me judte hain.', grammarCoach: 'Galat aur sahi vakya ko milao, phir chhota niyam yaad karo.', travelCoach: 'Isse asli yatra pal ki tarah karo: samjho, jawab do, aur upyogi phrase save karo.', workCoach: 'Interview ki tarah jawab do: saaf, vinamra, aur rachit.', listeningCoach: 'Padhne se pehle suno. Progress me asli listening saboot chahiye, text se guess nahi.', weakWords: 'Kamzor shabd' } },
    games: { soundPop: { listenFirst: 'Pehle sound bajao, phir chuno.' }, feedback: { correct: 'Achha milan.', wrong: 'Sahi jawab: {answer}', meaning: 'Arth', example: 'Udaharan', hear: 'Suno', match: 'Jodi memory me pakki hui.', tryAgain: 'Clue dekho, phir aage badho.', tryPair: 'Abhi jodi nahi bani. Shabd aur visual clue milao.' } }
  },
  nl: {
    practice: { mixed: { goal: 'Doel', hiddenUntilAudio: 'De tekst verschijnt nadat je luistert.', pronunciationCoach: 'Luister, spreek na en neem op. Score en zwakke woorden tellen voor uitspraak.', grammarCoach: 'Vergelijk de fout met de correctie en onthoud de korte regel.', travelCoach: 'Oefen als een echte reissituatie: begrijpen, antwoorden en de nuttige zin bewaren.', workCoach: 'Antwoord als in een gesprek: helder, beleefd en gestructureerd.', listeningCoach: 'Luister voordat je leest. Voortgang moet echt luisteren bewijzen, niet raden via tekst.', weakWords: 'Zwakke woorden' } },
    games: { soundPop: { listenFirst: 'Speel eerst het geluid af en kies daarna.' }, feedback: { correct: 'Goede koppeling.', wrong: 'Juiste antwoord: {answer}', meaning: 'Betekenis', example: 'Voorbeeld', hear: 'Luisteren', match: 'Koppeling vastgezet in je geheugen.', tryAgain: 'Bekijk de hint en ga verder.', tryPair: 'Nog geen set. Vergelijk het woord met de beeldhint.' } }
  },
  pl: {
    practice: { mixed: { goal: 'Cel', hiddenUntilAudio: 'Tekst pojawi sie po odsluchaniu.', pronunciationCoach: 'Posluchaj, powtorz i nagraj. Wynik oraz slabe slowa licza sie do wymowy.', grammarCoach: 'Porownaj blad z poprawka i zapamietaj krotka regule.', travelCoach: 'Cwicz jak prawdziwa sytuacje w podrozy: zrozum, odpowiedz i zapisz przydatna fraze.', workCoach: 'Odpowiadaj jak podczas rozmowy: jasno, uprzejmie i z dobra struktura.', listeningCoach: 'Najpierw sluchaj, potem czytaj. Postep ma pokazac sluchanie, nie zgadywanie z tekstu.', weakWords: 'Slabe slowa' } },
    games: { soundPop: { listenFirst: 'Najpierw odtworz dzwiek, potem wybierz.' }, feedback: { correct: 'Dobre dopasowanie.', wrong: 'Poprawna odpowiedz: {answer}', meaning: 'Znaczenie', example: 'Przyklad', hear: 'Posluchaj', match: 'Zestaw utrwalony w pamieci.', tryAgain: 'Sprawdz wskazowke i idz dalej.', tryPair: 'To jeszcze nie zestaw. Porownaj slowo ze wskazowka wizualna.' } }
  },
  tr: {
    practice: { mixed: { goal: 'Hedef', hiddenUntilAudio: 'Metin dinledikten sonra açılır.', pronunciationCoach: 'Dinle, gölge gibi tekrar et ve kaydet. Puan ve zayıf kelimeler telaffuz ilerlemesine eklenir.', grammarCoach: 'Hatalı ve düzeltilmiş cümleyi karşılaştır, kısa kuralı hatırla.', travelCoach: 'Gerçek bir seyahat anı gibi çalış: anla, cevap ver, yararlı ifadeyi kaydet.', workCoach: 'Mülakattaki gibi yanıtla: net, nazik ve düzenli.', listeningCoach: 'Okumadan önce dinle. İlerleme metinden tahmin etmeyi değil gerçek dinlemeyi göstermeli.', weakWords: 'Zayıf kelimeler' } },
    games: { soundPop: { listenFirst: 'Önce sesi çal, sonra seç.' }, feedback: { correct: 'İyi eşleşme.', wrong: 'Doğru cevap: {answer}', meaning: 'Anlam', example: 'Örnek', hear: 'Dinle', match: 'Eşleşme hafızaya yerleşti.', tryAgain: 'İpucunu incele ve devam et.', tryPair: 'Henüz eşleşme değil. Kelimeyle görsel ipucunu karşılaştır.' } }
  },
  id: {
    practice: { mixed: { goal: 'Tujuan', hiddenUntilAudio: 'Teks terbuka setelah kamu mendengar audio.', pronunciationCoach: 'Dengarkan, tirukan, lalu rekam. Skor dan kata lemah masuk ke progres pelafalan.', grammarCoach: 'Bandingkan kesalahan dengan koreksi, lalu ingat aturan singkatnya.', travelCoach: 'Latih seperti situasi perjalanan nyata: pahami, jawab, dan simpan frasa berguna.', workCoach: 'Jawab seperti wawancara: jelas, sopan, dan terstruktur.', listeningCoach: 'Dengarkan sebelum membaca. Progres harus membuktikan mendengar, bukan menebak dari teks.', weakWords: 'Kata lemah' } },
    games: { soundPop: { listenFirst: 'Putar suara dulu, lalu pilih.' }, feedback: { correct: 'Cocok dengan baik.', wrong: 'Jawaban benar: {answer}', meaning: 'Arti', example: 'Contoh', hear: 'Dengarkan', match: 'Pasangan masuk ke memori.', tryAgain: 'Pelajari petunjuk, lalu lanjut.', tryPair: 'Belum menjadi pasangan. Bandingkan kata dengan petunjuk visual.' } }
  },
  ru: {
    practice: { mixed: { goal: 'Tsel', hiddenUntilAudio: 'Tekst otkroetsya posle proslushivaniya.', pronunciationCoach: 'Slushay, povtoryay i zapisivay. Ball i slabye slova idut v progress proiznosheniya.', grammarCoach: 'Sravni oshibku s ispravleniem i zapomni korotkoe pravilo.', travelCoach: 'Treniruy kak realnuyu poezdku: poymi, otvet i sohrani poleznuyu frazu.', workCoach: 'Otvechay kak na sobesedovanii: yasno, vezhlivo i strukturirovanno.', listeningCoach: 'Snachala slushay, potom chitay. Progress dolzhen dokazat slushanie, ne ugadyvanie po tekstu.', weakWords: 'Slabye slova' } },
    games: { soundPop: { listenFirst: 'Snachala vklyuchi zvuk, potom vyberi.' }, feedback: { correct: 'Horoshee sootvetstvie.', wrong: 'Pravilnyy otvet: {answer}', meaning: 'Smysl', example: 'Primer', hear: 'Poslushat', match: 'Para zakreplena v pamyati.', tryAgain: 'Izuchi podskazku i prodolzhay.', tryPair: 'Eto poka ne para. Sravni slovo i vizualnuyu podskazku.' } }
  }
};

const targetRuntimeOverrides = {
  pt: {
    games: {
      title: 'Jogos',
      sourceStarter: 'Pacote inicial',
      sourceAi: 'IA',
      sourceMixed: 'Sua lista de vocabulario + inicial',
      memory: { title: 'Memoria com icones', meta: '{matches}/{total} pares' },
      sprint: { title: 'Sprint de palavras' },
      sentence: { title: 'Construtor de frases' }
    }
  },
  fr: {
    practice: {
      recommendedBody: 'Commencez par 4 etapes: ecouter, retrouver, parler et sauvegarder.'
    },
    games: {
      title: 'Jeux',
      sourceStarter: 'Pack de depart',
      sourceAi: 'IA',
      sourceMixed: 'Votre liste de vocabulaire + depart',
      fallbackRound: 'Ronde de depart chargee.',
      memory: { title: 'Memoire avec icones', meta: '{matches}/{total} paires' },
      sprint: { title: 'Sprint de mots' },
      sentence: { title: 'Constructeur de phrases' }
    }
  },
  it: {
    practice: {
      recommendedBody: 'Inizia con 4 passi: ascolto, richiamo, parlato e salvataggio.'
    },
    games: {
      title: 'Giochi',
      sourceStarter: 'Pacchetto iniziale',
      sourceAi: 'IA',
      sourceMixed: 'La tua lista di vocaboli + iniziale',
      fallbackRound: 'Round iniziale caricato.',
      memory: { title: 'Memoria con icone', meta: '{matches}/{total} coppie' },
      sprint: { title: 'Sprint parole' },
      sentence: { title: 'Costruttore di frasi' }
    }
  },
  de: {
    practice: {
      recommendedBody: 'Starte mit 4 Schritten: horen, abrufen, sprechen und speichern.',
      mixed: { sub: 'Hore, wahle, sprich und speichere neue Worter in einer adaptiven Runde.' }
    },
    games: {
      title: 'Spiele',
      sourceStarter: 'Starterpaket',
      sourceAi: 'KI',
      sourceMixed: 'Deine Wortschatzliste + Starterpaket',
      generating: 'Eine neue Runde wird erstellt...',
      fallbackRound: 'Starterrunde geladen.',
      memory: { title: 'Icon-Memory', meta: '{matches}/{total} Paare' },
      sprint: { title: 'Wort-Sprint' },
      sentence: { title: 'Satz-Baukasten' }
    },
    story: { pickTitle: 'Wahle eine Geschichte', complete: 'Geschichte abgeschlossen' },
    cafe: { pickTitle: 'Wahle eine Szene', start: 'Cafe starten', topic: { travel: 'Reisen' } },
    mirror: { record: 'Aufnehmen' }
  },
  ja: {
    practice: {
      recommendedBody: '聞く、思い出す、話す、保存する4ステップから始めましょう。',
      mixed: { sub: '聞く、選ぶ、話す、保存する練習を1回の適応ラウンドで行います。' }
    },
    games: {
      title: 'ゲーム',
      sourceStarter: 'スターターパック',
      sourceAi: 'AIコーチ',
      sourceMixed: 'あなたの単語リスト + スターター',
      generating: '新しいラウンドを作成中...',
      fallbackRound: 'スターターラウンドを読み込みました。',
      memory: { title: '絵文字メモリー', meta: '{matches}/{total}組' },
      sprint: { title: '単語スプリント' },
      sentence: { title: '文作り' }
    },
    story: { pickTitle: 'ストーリーを選ぶ', complete: 'ストーリー完了' },
    cafe: { pickTitle: 'シーンを選ぶ', start: 'カフェを開始', topic: { travel: '旅行' } },
    mirror: { record: '録音' }
  },
  zh: {
    practice: {
      recommendedBody: '从4步混合开始：听、回忆、开口说、保存。',
      mixed: { sub: '在一轮自适应练习中完成听、选、说和保存新词。' }
    },
    games: {
      title: '游戏',
      sourceStarter: '入门词包',
      sourceAi: 'AI 教练',
      sourceMixed: '你的词汇列表 + 入门词包',
      generating: '正在生成新一轮...',
      fallbackRound: '已载入入门轮次。',
      memory: { title: '表情记忆配对', meta: '{matches}/{total} 组' },
      sprint: { title: '单词冲刺' },
      sentence: { title: '句子拼装' }
    },
    story: { pickTitle: '选择故事', complete: '故事完成' },
    cafe: { pickTitle: '选择场景', start: '开始咖啡馆练习', topic: { travel: '旅行' } },
    mirror: { record: '录音' }
  },
  ko: {
    practice: {
      recommendedBody: '듣기, 떠올리기, 말하기, 저장하기 4단계 믹스로 시작하세요.',
      mixed: { sub: '한 번의 적응형 라운드에서 듣고, 고르고, 말하고, 새 단어를 저장합니다.' }
    },
    games: {
      title: '게임',
      sourceStarter: '스타터 팩',
      sourceAi: 'AI 코치',
      sourceMixed: '내 단어 목록 + 스타터 팩',
      generating: '새 라운드를 만드는 중...',
      fallbackRound: '스타터 라운드를 불러왔습니다.',
      memory: { title: '이모지 메모리 매치', meta: '{matches}/{total}쌍' },
      sprint: { title: '단어 스프린트' },
      sentence: { title: '문장 만들기' }
    },
    story: { pickTitle: '스토리 선택', complete: '스토리 완료' },
    cafe: { pickTitle: '장면 선택', start: '카페 시작', topic: { travel: '여행' } },
    mirror: { record: '녹음' }
  },
  ar: {
    practice: {
      recommendedBody: 'ابدأ بمزيج من 4 خطوات: استماع، تذكر، تحدث، وحفظ.',
      mixed: { sub: 'استمع واختر وتحدث واحفظ كلمات جديدة في جولة تكيفية واحدة.' }
    },
    games: {
      title: 'الألعاب',
      sourceStarter: 'حزمة البداية',
      sourceAi: 'مدرب الذكاء الاصطناعي',
      sourceMixed: 'قائمة مفرداتك + حزمة البداية',
      generating: 'نبني جولة جديدة...',
      fallbackRound: 'تم تحميل جولة البداية.',
      memory: { title: 'مطابقة الذاكرة بالرموز', meta: '{matches}/{total} أزواج' },
      sprint: { title: 'سباق الكلمات' },
      sentence: { title: 'بناء الجمل' }
    },
    story: { pickTitle: 'اختر قصة', complete: 'اكتملت القصة' },
    cafe: { pickTitle: 'اختر مشهدا', start: 'ابدأ المقهى', topic: { travel: 'السفر' } },
    mirror: { record: 'تسجيل' }
  }
};

for (const lang of LANGS) {
  const file = path.join(UI_DIR, `${lang}.json`);
  const data = readJson(file);
  mergeMissing(data, base);
  if (navOverrides[lang]) merge(data, { nav: navOverrides[lang] });
  merge(data, overrides[lang] || {});
  merge(data, targetRuntimeOverrides[lang] || {});
  merge(data, arcadeVisualOverrides[lang] || arcadeVisualOverrides.en);
  merge(data, learningFeedbackOverrides[lang] || {});
  delete data.practice?.flow?.flight;
  delete data.practice?.flow?.flightBody;
  delete data.games?.flight;
  writeJson(file, data);
}

const corpora = {
  de: [
    ['de_fischers', 'tongue_twister', 'Fischers Fritz fischt frische Fische.', 'Fischer Fritz catches fresh fish.', 'A2'],
    ['de_blaukraut', 'tongue_twister', 'Blaukraut bleibt Blaukraut und Brautkleid bleibt Brautkleid.', 'Red cabbage remains red cabbage and wedding dress remains wedding dress.', 'B1'],
    ['de_zehn_ziegen', 'tongue_twister', 'Zehn Ziegen zogen zehn Zentner Zucker zum Zoo.', 'Ten goats pulled sugar to the zoo.', 'B1'],
    ['de_schnecken', 'tongue_twister', 'Schnecken erschrecken, wenn Schnecken an Schnecken schlecken.', 'Snails get startled when snails lick snails.', 'B2'],
    ['de_zwetschgen', 'tongue_twister', 'Zwischen zwei Zwetschgenzweigen zwitschern zwei Schwalben.', 'Two swallows chirp between two plum branches.', 'B2'],
    ['de_cafe', 'phrase', 'Einen Kaffee mit Milch, bitte.', 'A coffee with milk, please.', 'A1'],
    ['de_station', 'phrase', 'Entschuldigung, wo ist der Bahnhof?', 'Excuse me, where is the train station?', 'A2'],
    ['de_team', 'phrase', 'Freut mich. Ich bin neu im Team.', 'Nice to meet you. I am new on the team.', 'A2'],
    ['de_hotel', 'phrase', 'Ich möchte einchecken. Ich habe eine Reservierung auf den Namen Müller.', 'I would like to check in. I have a reservation under Müller.', 'B1'],
    ['de_doctor', 'phrase', 'Mir geht es nicht gut. Können Sie bitte einen Arzt rufen?', 'I am not feeling well. Can you call a doctor, please?', 'B1']
  ],
  ja: [
    ['ja_namugi', 'tongue_twister', '生麦生米生卵。', 'Raw wheat, raw rice, raw egg.', 'A2'],
    ['ja_tonari', 'tongue_twister', '隣の客はよく柿食う客だ。', 'The customer next door often eats persimmons.', 'B1'],
    ['ja_pajama', 'tongue_twister', '赤パジャマ青パジャマ黄パジャマ。', 'Red pajamas, blue pajamas, yellow pajamas.', 'A2'],
    ['ja_bus', 'tongue_twister', 'バスガス爆発。', 'Bus gas explosion.', 'B1'],
    ['ja_niwa', 'tongue_twister', '裏庭には二羽、庭には二羽にわとりがいる。', 'There are two chickens in the backyard and two in the yard.', 'B2'],
    ['ja_cafe', 'phrase', 'コーヒーを一つお願いします。', 'One coffee, please.', 'A1'],
    ['ja_station', 'phrase', 'すみません、駅はどこですか。', 'Excuse me, where is the station?', 'A2'],
    ['ja_team', 'phrase', 'はじめまして。チームに入ったばかりです。', 'Nice to meet you. I am new to the team.', 'A2'],
    ['ja_hotel', 'phrase', 'チェックインしたいです。田中の名前で予約しています。', 'I would like to check in. I have a reservation under Tanaka.', 'B1'],
    ['ja_doctor', 'phrase', '具合が悪いです。医者を呼んでいただけますか。', 'I am not feeling well. Could you call a doctor?', 'B1']
  ],
  zh: [
    ['zh_si_shi', 'tongue_twister', '四是四，十是十，十四是十四。', 'Four is four, ten is ten, fourteen is fourteen.', 'A2'],
    ['zh_putao', 'tongue_twister', '吃葡萄不吐葡萄皮。', 'Eat grapes without spitting grape skins.', 'B1'],
    ['zh_mama', 'tongue_twister', '妈妈骑马，马慢，妈妈骂马。', 'Mother rides a horse; the horse is slow; mother scolds it.', 'B1'],
    ['zh_long', 'tongue_twister', '老龙恼怒闹老农。', 'The old dragon angrily bothers the old farmer.', 'B2'],
    ['zh_shan', 'tongue_twister', '山前有四十四棵死涩柿子树。', 'In front of the mountain are forty-four dry persimmon trees.', 'B2'],
    ['zh_cafe', 'phrase', '请给我一杯加奶的咖啡。', 'Please give me a coffee with milk.', 'A1'],
    ['zh_station', 'phrase', '请问，地铁站在哪里？', 'Excuse me, where is the metro station?', 'A2'],
    ['zh_team', 'phrase', '很高兴认识你。我是团队新成员。', 'Nice to meet you. I am new to the team.', 'A2'],
    ['zh_hotel', 'phrase', '我想办理入住。我用王先生的名字预订了房间。', 'I would like to check in. I have a reservation under Wang.', 'B1'],
    ['zh_doctor', 'phrase', '我感觉不舒服。可以帮我叫医生吗？', 'I am not feeling well. Can you call a doctor?', 'B1']
  ],
  ko: [
    ['ko_factory', 'tongue_twister', '간장 공장 공장장은 강 공장장이고 된장 공장 공장장은 장 공장장이다.', 'The soy sauce factory manager is Kang, and the paste factory manager is Jang.', 'B2'],
    ['ko_giraffe', 'tongue_twister', '내가 그린 기린 그림은 긴 기린 그림이다.', 'The giraffe picture I drew is a long giraffe picture.', 'B1'],
    ['ko_oil', 'tongue_twister', '참참참 참기름은 참 고소하다.', 'True sesame oil is truly nutty.', 'A2'],
    ['ko_seoul', 'tongue_twister', '서울특별시 특허허가과 허가과장.', 'The permit section chief of Seoul Special City patent office.', 'B2'],
    ['ko_bean', 'tongue_twister', '콩깍지 깐 콩깍지인가 안 깐 콩깍지인가.', 'Is it a peeled bean pod or an unpeeled bean pod?', 'B1'],
    ['ko_cafe', 'phrase', '커피 한 잔 주세요.', 'One coffee, please.', 'A1'],
    ['ko_station', 'phrase', '실례합니다, 지하철역이 어디예요?', 'Excuse me, where is the metro station?', 'A2'],
    ['ko_team', 'phrase', '만나서 반갑습니다. 저는 팀에 새로 왔어요.', 'Nice to meet you. I am new to the team.', 'A2'],
    ['ko_hotel', 'phrase', '체크인하고 싶어요. 김 이름으로 예약했어요.', 'I would like to check in. I have a reservation under Kim.', 'B1'],
    ['ko_doctor', 'phrase', '몸이 안 좋아요. 의사를 불러 주실 수 있나요?', 'I am not feeling well. Could you call a doctor?', 'B1']
  ],
  ar: [
    ['ar_khayt', 'tongue_twister', 'خيط حرير على حيط خليل.', "A silk thread on Khalil's wall.", 'A2'],
    ['ar_khabaz', 'tongue_twister', 'خبز خبازنا خير من خبز خبازكم.', "Our baker's bread is better than your baker's bread.", 'B1'],
    ['ar_taqs', 'tongue_twister', 'طقس قاس في قصر قيس.', "Harsh weather in Qais's palace.", 'B1'],
    ['ar_samak', 'tongue_twister', 'سبع سمكات سبحن سريعا.', 'Seven fish swam quickly.', 'B2'],
    ['ar_jamal', 'tongue_twister', 'جمل جميل يجري بجانب الجبل.', 'A beautiful camel runs beside the mountain.', 'A2'],
    ['ar_cafe', 'phrase', 'أريد قهوة بالحليب من فضلك.', 'I would like coffee with milk, please.', 'A1'],
    ['ar_station', 'phrase', 'عفوا، أين محطة المترو؟', 'Excuse me, where is the metro station?', 'A2'],
    ['ar_team', 'phrase', 'تشرفت بمعرفتك. أنا جديد في الفريق.', 'Nice to meet you. I am new to the team.', 'A2'],
    ['ar_hotel', 'phrase', 'أود تسجيل الدخول. لدي حجز باسم أحمد.', 'I would like to check in. I have a reservation under Ahmad.', 'B1'],
    ['ar_doctor', 'phrase', 'لا أشعر أنني بخير. هل يمكنك استدعاء طبيب؟', 'I am not feeling well. Can you call a doctor?', 'B1']
  ]
,
  hi: [
    ['hi-tw-1', 'tongue_twister', 'कच्चा पापड़, पक्का पापड़।', 'Raw wafer, cooked wafer.', 'A2'],
    ['hi-tw-2', 'tongue_twister', 'चंदू के चाचा ने चंदू की चाची को चाँदनी चौक में चटनी चटाई।', "Chandu's uncle gave Chandu's aunt chutney in Chandni Chowk.", 'B2'],
    ['hi-phrase-1', 'phrase', 'मुझे टिकट खरीदना है।', 'I need to buy a ticket.', 'A1'],
    ['hi-phrase-2', 'phrase', 'कृपया धीरे बोलिए।', 'Please speak slowly.', 'A1'],
    ['hi-phrase-3', 'phrase', 'यह खाना बहुत स्वादिष्ट है।', 'This food is very tasty.', 'A2'],
    ['hi-phrase-4', 'phrase', 'मैं हर दिन हिंदी का अभ्यास करता हूँ।', 'I practice Hindi every day.', 'A2'],
    ['hi-phrase-5', 'phrase', 'आपसे मिलकर खुशी हुई।', 'Nice to meet you.', 'A1'],
    ['hi-phrase-6', 'phrase', 'कल मौसम कैसा रहेगा?', 'What will the weather be like tomorrow?', 'B1'],
    ['hi-phrase-7', 'phrase', 'मुझे अपने उच्चारण पर काम करना है।', 'I need to work on my pronunciation.', 'B1'],
    ['hi-phrase-8', 'phrase', 'क्या आप इसे दोबारा समझा सकते हैं?', 'Can you explain this again?', 'B1']
  ],
  nl: [
    ['nl-tw-1', 'tongue_twister', 'De kat krabt de krullen van de trap', 'The cat scratches the curls from the stairs', 'A2'],
    ['nl-tw-2', 'tongue_twister', 'Achtentachtig prachtige grachten', 'Eighty-eight beautiful canals', 'B1'],
    ['nl-phrase-1', 'phrase', 'Mag ik een koffie bestellen?', 'May I order a coffee?', 'A1'],
    ['nl-phrase-2', 'phrase', 'Kunt u langzamer spreken?', 'Can you speak more slowly?', 'A1'],
    ['nl-phrase-3', 'phrase', 'Ik oefen elke dag Nederlands', 'I practice Dutch every day', 'A2'],
    ['nl-phrase-4', 'phrase', 'Leuk je te ontmoeten', 'Nice to meet you', 'A1'],
    ['nl-phrase-5', 'phrase', 'Waar is het station?', 'Where is the station?', 'A1'],
    ['nl-phrase-6', 'phrase', 'Ik wil mijn uitspraak verbeteren', 'I want to improve my pronunciation', 'B1'],
    ['nl-phrase-7', 'phrase', 'Kunnen we deze zin herhalen?', 'Can we repeat this sentence?', 'B1'],
    ['nl-phrase-8', 'phrase', 'Vandaag praat ik met meer vertrouwen', 'Today I speak with more confidence', 'B1']
  ],
  pl: [
    ['pl-tw-1', 'tongue_twister', 'Chrząszcz brzmi w trzcinie.', 'A beetle buzzes in the reeds.', 'B1'],
    ['pl-tw-2', 'tongue_twister', 'W Szczebrzeszynie chrząszcz brzmi w trzcinie.', 'In Szczebrzeszyn a beetle buzzes in the reeds.', 'B2'],
    ['pl-phrase-1', 'phrase', 'Poproszę kawę.', 'A coffee, please.', 'A1'],
    ['pl-phrase-2', 'phrase', 'Proszę mówić wolniej.', 'Please speak more slowly.', 'A1'],
    ['pl-phrase-3', 'phrase', 'Uczę się polskiego codziennie.', 'I study Polish every day.', 'A2'],
    ['pl-phrase-4', 'phrase', 'Miło mi cię poznać.', 'Nice to meet you.', 'A1'],
    ['pl-phrase-5', 'phrase', 'Gdzie jest dworzec?', 'Where is the station?', 'A1'],
    ['pl-phrase-6', 'phrase', 'Chcę poprawić wymowę.', 'I want to improve my pronunciation.', 'B1'],
    ['pl-phrase-7', 'phrase', 'Powtórzmy to zdanie.', 'Let us repeat this sentence.', 'B1'],
    ['pl-phrase-8', 'phrase', 'Dzisiaj mówię pewniej.', 'Today I speak more confidently.', 'B1']
  ],
  tr: [
    ['tr-tw-1', 'tongue_twister', 'Bir berber bir berbere, “Gel beraber bir berber dükkânı açalım,” demiş.', 'One barber told another barber, “Come, let us open a barber shop together.”', 'B1'],
    ['tr-tw-2', 'tongue_twister', 'Şu köşe yaz köşesi, şu köşe kış köşesi.', 'This corner is the summer corner; that corner is the winter corner.', 'A2'],
    ['tr-phrase-1', 'phrase', 'Bir kahve alabilir miyim?', 'Can I have a coffee?', 'A1'],
    ['tr-phrase-2', 'phrase', 'Lütfen daha yavaş konuşun.', 'Please speak more slowly.', 'A1'],
    ['tr-phrase-3', 'phrase', 'Türkçe pratik yapmak istiyorum.', 'I want to practice Turkish.', 'A2'],
    ['tr-phrase-4', 'phrase', 'Tanıştığımıza memnun oldum.', 'Nice to meet you.', 'A1'],
    ['tr-phrase-5', 'phrase', 'Bugün hava çok güzel.', 'The weather is very nice today.', 'A1'],
    ['tr-phrase-6', 'phrase', 'Bu cümleyi tekrar edebilir misiniz?', 'Can you repeat this sentence?', 'B1'],
    ['tr-phrase-7', 'phrase', 'Telaffuzumu geliştirmek istiyorum.', 'I want to improve my pronunciation.', 'B1'],
    ['tr-phrase-8', 'phrase', 'Pazarda nazikçe pazarlık yapalım.', 'Let us bargain politely at the market.', 'B2']
  ],
  id: [
    ['id-tw-1', 'tongue_twister', 'Kuku kaki kakekku kaku', 'My grandfather\'s toenails are stiff', 'A2'],
    ['id-tw-2', 'tongue_twister', 'Ular melingkar di pagar bundar', 'A snake coils around a round fence', 'B1'],
    ['id-phrase-1', 'phrase', 'Boleh saya pesan kopi?', 'May I order coffee?', 'A1'],
    ['id-phrase-2', 'phrase', 'Tolong bicara lebih pelan', 'Please speak more slowly', 'A1'],
    ['id-phrase-3', 'phrase', 'Saya berlatih bahasa Indonesia setiap hari', 'I practice Indonesian every day', 'A2'],
    ['id-phrase-4', 'phrase', 'Senang bertemu dengan Anda', 'Nice to meet you', 'A1'],
    ['id-phrase-5', 'phrase', 'Di mana stasiun terdekat?', 'Where is the nearest station?', 'A1'],
    ['id-phrase-6', 'phrase', 'Saya ingin memperbaiki pelafalan', 'I want to improve pronunciation', 'B1'],
    ['id-phrase-7', 'phrase', 'Bisakah kita ulangi kalimat ini?', 'Can we repeat this sentence?', 'B1'],
    ['id-phrase-8', 'phrase', 'Hari ini saya berbicara lebih percaya diri', 'Today I speak more confidently', 'B1']
  ],
  ru: [
    ['ru-tw-1', 'tongue_twister', 'На дворе трава, на траве дрова.', 'There is grass in the yard and firewood on the grass.', 'A2'],
    ['ru-tw-2', 'tongue_twister', 'Шла Саша по шоссе и сосала сушку.', 'Sasha walked along the road and chewed a bread ring.', 'B2'],
    ['ru-phrase-1', 'phrase', 'Где находится метро?', 'Where is the metro?', 'A1'],
    ['ru-phrase-2', 'phrase', 'Пожалуйста, говорите медленнее.', 'Please speak more slowly.', 'A1'],
    ['ru-phrase-3', 'phrase', 'Мне нужна помощь с произношением.', 'I need help with pronunciation.', 'A2'],
    ['ru-phrase-4', 'phrase', 'Я учу русский каждый день.', 'I study Russian every day.', 'A2'],
    ['ru-phrase-5', 'phrase', 'Очень приятно познакомиться.', 'Nice to meet you.', 'A1'],
    ['ru-phrase-6', 'phrase', 'Какой у вас любимый фильм?', 'What is your favorite movie?', 'B1'],
    ['ru-phrase-7', 'phrase', 'Я хочу говорить увереннее.', 'I want to speak more confidently.', 'B1'],
    ['ru-phrase-8', 'phrase', 'Давайте повторим это предложение.', 'Let us repeat this sentence.', 'B1']
  ]
};

fs.mkdirSync(path.join(UI_DIR, 'karaoke'), { recursive: true });
for (const [language, rows] of Object.entries(corpora)) {
  writeJson(path.join(UI_DIR, 'karaoke', `${language}.json`), {
    language,
    items: rows.map(([id, category, text, translation, difficulty]) => ({ id, category, text, translation, difficulty }))
  });
}
