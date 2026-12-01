import { readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const COURSE_BETA_COPY = Object.freeze({
  en: {
    oldAvailability: 'Structured courses are in development, starting with English and Spanish.',
    eyebrow: 'NEW COURSE BETA',
    title: 'English and Spanish courses from A0 to C2 are now in beta.',
    englishCta: 'Learn English',
    spanishCta: 'Learn Spanish',
    dashboardTitle: 'Your A0–C2 course beta is ready.',
    dashboardCta: 'Open my course',
  },
  es: {
    oldAvailability: 'Los cursos estructurados están en desarrollo, empezando por inglés y español.',
    eyebrow: 'NUEVA BETA DE CURSOS',
    title: 'Los cursos de inglés y español de A0 a C2 ya están en beta.',
    englishCta: 'Aprender inglés',
    spanishCta: 'Aprender español',
    dashboardTitle: 'Tu curso beta de A0 a C2 está listo.',
    dashboardCta: 'Abrir mi curso',
  },
  pt: {
    oldAvailability: 'Os cursos estruturados estão em desenvolvimento, começando por inglês e espanhol.',
    eyebrow: 'NOVA BETA DE CURSOS',
    title: 'Os cursos de inglês e espanhol do A0 ao C2 já estão em beta.',
    englishCta: 'Aprender inglês',
    spanishCta: 'Aprender espanhol',
    dashboardTitle: 'Seu curso beta do A0 ao C2 está pronto.',
    dashboardCta: 'Abrir meu curso',
  },
  fr: {
    oldAvailability: 'Les cours structurés sont en développement, en commençant par l’anglais et l’espagnol.',
    eyebrow: 'NOUVELLE BÊTA DE COURS',
    title: 'Les cours d’anglais et d’espagnol du niveau A0 au C2 sont maintenant en bêta.',
    englishCta: 'Apprendre l’anglais',
    spanishCta: 'Apprendre l’espagnol',
    dashboardTitle: 'Votre cours bêta A0–C2 est prêt.',
    dashboardCta: 'Ouvrir mon cours',
  },
  it: {
    oldAvailability: 'I corsi strutturati sono in fase di sviluppo, a partire da inglese e spagnolo.',
    eyebrow: 'NUOVA BETA DEI CORSI',
    title: 'I corsi di inglese e spagnolo da A0 a C2 sono ora in beta.',
    englishCta: 'Impara l’inglese',
    spanishCta: 'Impara lo spagnolo',
    dashboardTitle: 'Il tuo corso beta A0–C2 è pronto.',
    dashboardCta: 'Apri il mio corso',
  },
  de: {
    oldAvailability: 'Strukturierte Kurse sind in Entwicklung, beginnend mit Englisch und Spanisch.',
    eyebrow: 'NEUE KURS-BETA',
    title: 'Die Englisch- und Spanischkurse von A0 bis C2 sind jetzt als Beta verfügbar.',
    englishCta: 'Englisch lernen',
    spanishCta: 'Spanisch lernen',
    dashboardTitle: 'Dein A0–C2-Betakurs ist bereit.',
    dashboardCta: 'Meinen Kurs öffnen',
  },
  ja: {
    oldAvailability: '体系的なコースは英語とスペイン語から開発中です。',
    eyebrow: '新しいコースベータ',
    title: '英語とスペイン語のA0〜C2コースをベータ版で公開しました。',
    englishCta: '英語を学ぶ',
    spanishCta: 'スペイン語を学ぶ',
    dashboardTitle: 'A0〜C2コースのベータ版を利用できます。',
    dashboardCta: 'コースを開く',
  },
  zh: {
    oldAvailability: '结构化课程正在开发中，将先推出英语和西班牙语。',
    eyebrow: '全新课程测试版',
    title: '英语和西班牙语 A0–C2 课程现已开放测试。',
    englishCta: '学习英语',
    spanishCta: '学习西班牙语',
    dashboardTitle: '你的 A0–C2 课程测试版已就绪。',
    dashboardCta: '打开我的课程',
  },
  ko: {
    oldAvailability: '체계적인 코스는 영어와 스페인어부터 개발 중입니다.',
    eyebrow: '새 코스 베타',
    title: '영어와 스페인어 A0–C2 코스가 베타로 제공됩니다.',
    englishCta: '영어 배우기',
    spanishCta: '스페인어 배우기',
    dashboardTitle: 'A0–C2 코스 베타가 준비되었습니다.',
    dashboardCta: '내 코스 열기',
  },
  ar: {
    oldAvailability: 'يجري تطوير الدورات المنظمة بدءًا بالإنجليزية والإسبانية.',
    eyebrow: 'نسخة تجريبية جديدة للدورات',
    title: 'دورتا الإنجليزية والإسبانية من A0 إلى C2 متاحتان الآن بنسخة تجريبية.',
    englishCta: 'تعلّم الإنجليزية',
    spanishCta: 'تعلّم الإسبانية',
    dashboardTitle: 'نسختك التجريبية من دورة A0–C2 جاهزة.',
    dashboardCta: 'فتح دورتي',
  },
  hi: {
    oldAvailability: 'संरचित पाठ्यक्रम विकसित किए जा रहे हैं, शुरुआत अंग्रेज़ी और स्पेनिश से होगी।',
    eyebrow: 'नया कोर्स बीटा',
    title: 'अंग्रेज़ी और स्पेनिश के A0–C2 कोर्स अब बीटा में उपलब्ध हैं।',
    englishCta: 'अंग्रेज़ी सीखें',
    spanishCta: 'स्पेनिश सीखें',
    dashboardTitle: 'आपका A0–C2 कोर्स बीटा तैयार है।',
    dashboardCta: 'मेरा कोर्स खोलें',
  },
  nl: {
    oldAvailability: 'Gestructureerde cursussen zijn in ontwikkeling, te beginnen met Engels en Spaans.',
    eyebrow: 'NIEUWE CURSUSBÈTA',
    title: 'De cursussen Engels en Spaans van A0 tot C2 zijn nu beschikbaar als bèta.',
    englishCta: 'Engels leren',
    spanishCta: 'Spaans leren',
    dashboardTitle: 'Je A0–C2-cursusbèta staat klaar.',
    dashboardCta: 'Mijn cursus openen',
  },
  pl: {
    oldAvailability: 'Uporządkowane kursy są w przygotowaniu, począwszy od angielskiego i hiszpańskiego.',
    eyebrow: 'NOWA WERSJA BETA KURSÓW',
    title: 'Kursy angielskiego i hiszpańskiego od A0 do C2 są już dostępne w wersji beta.',
    englishCta: 'Ucz się angielskiego',
    spanishCta: 'Ucz się hiszpańskiego',
    dashboardTitle: 'Twój kurs beta A0–C2 jest gotowy.',
    dashboardCta: 'Otwórz mój kurs',
  },
  tr: {
    oldAvailability: 'Yapılandırılmış kurslar İngilizce ve İspanyolcadan başlayarak geliştirilmektedir.',
    eyebrow: 'YENİ KURS BETASI',
    title: 'A0’dan C2’ye İngilizce ve İspanyolca kursları artık beta olarak sunuluyor.',
    englishCta: 'İngilizce öğren',
    spanishCta: 'İspanyolca öğren',
    dashboardTitle: 'A0–C2 kurs betanız hazır.',
    dashboardCta: 'Kursumu aç',
  },
  id: {
    oldAvailability: 'Kursus terstruktur sedang dikembangkan, dimulai dengan bahasa Inggris dan Spanyol.',
    eyebrow: 'BETA KURSUS BARU',
    title: 'Kursus bahasa Inggris dan Spanyol dari A0 hingga C2 kini tersedia dalam versi beta.',
    englishCta: 'Belajar bahasa Inggris',
    spanishCta: 'Belajar bahasa Spanyol',
    dashboardTitle: 'Beta kursus A0–C2 Anda sudah siap.',
    dashboardCta: 'Buka kursus saya',
  },
  ru: {
    oldAvailability: 'Структурированные курсы находятся в разработке, начиная с английского и испанского.',
    eyebrow: 'НОВАЯ БЕТА-ВЕРСИЯ КУРСОВ',
    title: 'Курсы английского и испанского от A0 до C2 теперь доступны в бета-версии.',
    englishCta: 'Учить английский',
    spanishCta: 'Учить испанский',
    dashboardTitle: 'Ваш бета-курс A0–C2 готов.',
    dashboardCta: 'Открыть мой курс',
  },
});

export const COURSE_RELEASE_COPY = Object.freeze({
  en: {
    eyebrow: 'ENGLISH & SPANISH COURSES',
    title: 'Learn English or Spanish from A0 to C2.',
    dashboardCta: 'Open a course',
  },
  es: {
    eyebrow: 'CURSOS DE INGLÉS Y ESPAÑOL',
    title: 'Aprende inglés o español desde A0 hasta C2.',
    dashboardCta: 'Abrir un curso',
  },
});

export const REMOVED_COURSE_DISCLOSURES = Object.freeze({
  ar: 'اتبع مسارًا أنشأه الذكاء الاصطناعي ومتوافقًا مع CEFR: الإنجليزية بشرح إسباني أو الإسبانية بشرح إنجليزي. HablaYa غير معتمد خارجيًا وفق CEFR، والمراجعة التحريرية البشرية مستمرة.',
  de: 'Folge einem KI-erstellten, am GER ausgerichteten Lernpfad: Englisch mit spanischen Erklärungen oder Spanisch mit englischen Erklärungen. HablaYa ist nicht extern nach dem GER zertifiziert; die redaktionelle Prüfung durch Menschen läuft weiter.',
  en: 'Follow an AI-authored, CEFR-aligned path for English with Spanish explanations or Spanish with English explanations. HablaYa is not externally CEFR-certified, and human editorial review is ongoing.',
  es: 'Sigue una ruta creada con IA y alineada con el MCER: inglés con explicaciones en español o español con explicaciones en inglés. HablaYa no cuenta con certificación externa del MCER y la revisión editorial humana continúa.',
  fr: 'Suivez un parcours créé par l’IA et aligné sur le CECR : anglais avec explications en espagnol ou espagnol avec explications en anglais. HablaYa n’est pas certifié par un organisme externe au titre du CECR, et la révision éditoriale humaine se poursuit.',
  hi: 'AI द्वारा तैयार और CEFR के अनुरूप सीखने का मार्ग अपनाएँ: स्पेनिश व्याख्याओं के साथ अंग्रेज़ी या अंग्रेज़ी व्याख्याओं के साथ स्पेनिश। HablaYa को बाहरी CEFR प्रमाणन प्राप्त नहीं है और मानवीय संपादकीय समीक्षा जारी है।',
  id: 'Ikuti jalur yang ditulis AI dan selaras dengan CEFR: bahasa Inggris dengan penjelasan bahasa Spanyol atau bahasa Spanyol dengan penjelasan bahasa Inggris. HablaYa tidak memiliki sertifikasi CEFR eksternal dan peninjauan editorial oleh manusia masih berlangsung.',
  it: 'Segui un percorso creato dall’IA e allineato al QCER: inglese con spiegazioni in spagnolo o spagnolo con spiegazioni in inglese. HablaYa non dispone di una certificazione QCER esterna e la revisione editoriale umana è in corso.',
  ja: 'AIが作成しCEFRに沿って設計した学習パスです。スペイン語の説明で英語を、または英語の説明でスペイン語を学べます。HablaYaは外部のCEFR認証を受けておらず、人による編集レビューを継続中です。',
  ko: 'AI가 작성하고 CEFR에 맞춘 학습 경로를 따라가세요. 스페인어 설명으로 영어를, 영어 설명으로 스페인어를 배울 수 있습니다. HablaYa는 외부 CEFR 인증을 받지 않았으며 사람의 편집 검토가 진행 중입니다.',
  nl: 'Volg een door AI geschreven leerpad dat is afgestemd op het ERK: Engels met Spaanse uitleg of Spaans met Engelse uitleg. HablaYa is niet extern ERK-gecertificeerd en menselijke redactionele controle loopt nog.',
  pl: 'Skorzystaj ze ścieżki stworzonej przez AI i zgodnej z CEFR: angielski z objaśnieniami po hiszpańsku lub hiszpański z objaśnieniami po angielsku. HablaYa nie ma zewnętrznego certyfikatu CEFR, a przegląd redakcyjny przez ludzi nadal trwa.',
  pt: 'Siga uma trilha criada por IA e alinhada ao CEFR: inglês com explicações em espanhol ou espanhol com explicações em inglês. A HablaYa não tem certificação externa do CEFR, e a revisão editorial humana está em andamento.',
  ru: 'Пройдите созданный ИИ и согласованный с CEFR путь: английский с объяснениями на испанском или испанский с объяснениями на английском. HablaYa не имеет внешней сертификации CEFR, а редакционная проверка специалистами продолжается.',
  tr: 'AI tarafından yazılan ve CEFR ile uyumlu bir yolu izleyin: İspanyolca açıklamalarla İngilizce veya İngilizce açıklamalarla İspanyolca. HablaYa harici CEFR sertifikasına sahip değildir ve insan editör incelemesi sürmektedir.',
  zh: '学习由 AI 编写并参照 CEFR 设计的完整路径：使用西班牙语讲解学习英语，或使用英语讲解学习西班牙语。HablaYa 未获得外部 CEFR 认证，人工编辑审核仍在进行中。',
});

export const NEUTRAL_PROGRESS_COPY = Object.freeze({
  ar: { how3Desc: 'يتحدّث تقدّمك تلقائيًا من المستوى التمهيدي (A0) إلى المستوى المتقدم (C2).', skillSub: 'تفصيل مهاراتك' },
  de: { how3Desc: 'Dein Fortschritt wird von Einstieg (A0) bis Fortgeschritten (C2) automatisch aktualisiert.', skillSub: 'Deine Kompetenzübersicht' },
  en: { how3Desc: 'Your progress updates automatically from Intro (A0) through Advanced (C2).', skillSub: 'Your skill breakdown' },
  es: { how3Desc: 'Tu progreso se actualiza automáticamente desde Introducción (A0) hasta Avanzado (C2).', skillSub: 'Tu desglose de habilidades' },
  fr: { how3Desc: 'Votre progression évolue automatiquement de Début (A0) à Avancé (C2).', skillSub: 'Votre profil de compétences' },
  hi: { how3Desc: 'आपकी प्रगति परिचय (A0) से उन्नत (C2) तक अपने आप अपडेट होती है।', skillSub: 'आपके कौशल का विवरण' },
  id: { how3Desc: 'Kemajuan Anda diperbarui otomatis dari Pengantar (A0) hingga Mahir (C2).', skillSub: 'Rincian keterampilan Anda' },
  it: { how3Desc: 'I tuoi progressi si aggiornano automaticamente da Introduzione (A0) ad Avanzato (C2).', skillSub: 'Il tuo profilo delle abilità' },
  ja: { how3Desc: '進捗は入門（A0）から上級（C2）まで自動的に更新されます。', skillSub: 'スキルの内訳' },
  ko: { how3Desc: '진도는 입문(A0)부터 고급(C2)까지 자동으로 갱신됩니다.', skillSub: '기술별 세부 정보' },
  nl: { how3Desc: 'Je voortgang wordt automatisch bijgewerkt van Intro (A0) tot Gevorderd (C2).', skillSub: 'Je vaardigheidsoverzicht' },
  pl: { how3Desc: 'Twoje postępy aktualizują się automatycznie od Wstępu (A0) do poziomu Zaawansowanego (C2).', skillSub: 'Twój profil umiejętności' },
  pt: { how3Desc: 'Seu progresso é atualizado automaticamente do Iniciante (A0) ao Avançado (C2).', skillSub: 'Seu detalhamento de habilidades' },
  ru: { how3Desc: 'Ваш прогресс обновляется автоматически от вводного уровня (A0) до продвинутого (C2).', skillSub: 'Разбивка по навыкам' },
  tr: { how3Desc: 'İlerlemeniz Giriş (A0) düzeyinden İleri (C2) düzeye otomatik olarak güncellenir.', skillSub: 'Beceri dökümünüz' },
  zh: { how3Desc: '你的进度会从入门（A0）到高级（C2）自动更新。', skillSub: '你的技能明细' },
});

const LEGACY_AVAILABILITY_VARIANTS = {
  es: ['Los cursos estructurados están en desarrollo, empezando por inglés y español;'],
  pt: ['Os cursos estruturados estão em desenvolvimento, começando por inglês e espanhol;'],
  fr: ['Les cours structurés sont en développement, en commençant par l’anglais et l’espagnol ;'],
  it: [
    'I corsi strutturati sono in sviluppo, a partire da inglese e spagnolo.',
    'I corsi strutturati sono in sviluppo, a partire da inglese e spagnolo;',
  ],
};

export const COURSE_UNAVAILABLE_COPY = Object.freeze({
  en: {
    pair: 'This structured course is not available with your current explanation language. AI practice remains available.',
    language: 'Structured courses are not available for this target language yet. AI practice remains available in all 16 languages.',
    preparing: 'This structured course is still being prepared. AI practice remains available in all 16 languages.',
  },
  es: {
    pair: 'Este curso estructurado no está disponible con tu idioma actual de explicaciones. La práctica con IA sigue disponible.',
    language: 'Los cursos estructurados aún no están disponibles para este idioma objetivo. La práctica con IA sigue disponible en los 16 idiomas.',
    preparing: 'Este curso estructurado aún se está preparando. La práctica con IA sigue disponible en los 16 idiomas.',
  },
  pt: {
    pair: 'Este curso estruturado não está disponível com seu idioma de explicações atual. A prática com IA continua disponível.',
    language: 'Os cursos estruturados ainda não estão disponíveis para este idioma de destino. A prática com IA continua disponível nos 16 idiomas.',
    preparing: 'Este curso estruturado ainda está sendo preparado. A prática com IA continua disponível nos 16 idiomas.',
  },
  fr: {
    pair: 'Ce cours structuré n’est pas disponible avec votre langue d’explication actuelle. La pratique avec l’IA reste disponible.',
    language: 'Les cours structurés ne sont pas encore disponibles pour cette langue cible. La pratique avec l’IA reste disponible dans les 16 langues.',
    preparing: 'Ce cours structuré est encore en préparation. La pratique avec l’IA reste disponible dans les 16 langues.',
  },
  it: {
    pair: 'Questo corso strutturato non è disponibile con la lingua di spiegazione attuale. La pratica con l’IA resta disponibile.',
    language: 'I corsi strutturati non sono ancora disponibili per questa lingua di studio. La pratica con l’IA resta disponibile in tutte le 16 lingue.',
    preparing: 'Questo corso strutturato è ancora in preparazione. La pratica con l’IA resta disponibile in tutte le 16 lingue.',
  },
  de: {
    pair: 'Dieser strukturierte Kurs ist mit deiner aktuellen Erklärungssprache nicht verfügbar. KI-Übungen bleiben verfügbar.',
    language: 'Strukturierte Kurse sind für diese Zielsprache noch nicht verfügbar. KI-Übungen bleiben in allen 16 Sprachen verfügbar.',
    preparing: 'Dieser strukturierte Kurs wird noch vorbereitet. KI-Übungen bleiben in allen 16 Sprachen verfügbar.',
  },
  ja: {
    pair: 'この体系的なコースは現在の説明言語では利用できません。AI練習は引き続き利用できます。',
    language: 'この学習言語向けの体系的なコースはまだ利用できません。AI練習は16言語すべてで引き続き利用できます。',
    preparing: 'この体系的なコースは現在準備中です。AI練習は16言語すべてで引き続き利用できます。',
  },
  zh: {
    pair: '此结构化课程暂不支持你当前的讲解语言。AI 练习仍可使用。',
    language: '此目标语言的结构化课程尚未开放。全部 16 种语言的 AI 练习仍可使用。',
    preparing: '此结构化课程仍在准备中。全部 16 种语言的 AI 练习仍可使用。',
  },
  ko: {
    pair: '이 체계적인 코스는 현재 선택한 설명 언어로 제공되지 않습니다. AI 연습은 계속 이용할 수 있습니다.',
    language: '이 학습 언어의 체계적인 코스는 아직 제공되지 않습니다. AI 연습은 16개 언어 모두에서 계속 이용할 수 있습니다.',
    preparing: '이 체계적인 코스는 아직 준비 중입니다. AI 연습은 16개 언어 모두에서 계속 이용할 수 있습니다.',
  },
  ar: {
    pair: 'هذه الدورة المنظمة غير متاحة بلغة الشرح الحالية. يظل تدريب الذكاء الاصطناعي متاحًا.',
    language: 'الدورات المنظمة غير متاحة بعد لهذه اللغة المستهدفة. يظل تدريب الذكاء الاصطناعي متاحًا باللغات الست عشرة.',
    preparing: 'لا تزال هذه الدورة المنظمة قيد الإعداد. يظل تدريب الذكاء الاصطناعي متاحًا باللغات الست عشرة.',
  },
  hi: {
    pair: 'यह संरचित कोर्स आपकी मौजूदा व्याख्या भाषा में उपलब्ध नहीं है। AI अभ्यास उपलब्ध रहता है।',
    language: 'इस लक्ष्य भाषा के लिए संरचित कोर्स अभी उपलब्ध नहीं हैं। AI अभ्यास सभी 16 भाषाओं में उपलब्ध रहता है।',
    preparing: 'यह संरचित कोर्स अभी तैयार किया जा रहा है। AI अभ्यास सभी 16 भाषाओं में उपलब्ध रहता है।',
  },
  nl: {
    pair: 'Deze gestructureerde cursus is niet beschikbaar met je huidige uitlegtaal. AI-oefeningen blijven beschikbaar.',
    language: 'Gestructureerde cursussen zijn nog niet beschikbaar voor deze doeltaal. AI-oefeningen blijven beschikbaar in alle 16 talen.',
    preparing: 'Deze gestructureerde cursus wordt nog voorbereid. AI-oefeningen blijven beschikbaar in alle 16 talen.',
  },
  pl: {
    pair: 'Ten uporządkowany kurs nie jest dostępny w obecnym języku objaśnień. Ćwiczenia z AI pozostają dostępne.',
    language: 'Uporządkowane kursy nie są jeszcze dostępne dla tego języka docelowego. Ćwiczenia z AI pozostają dostępne we wszystkich 16 językach.',
    preparing: 'Ten uporządkowany kurs jest jeszcze przygotowywany. Ćwiczenia z AI pozostają dostępne we wszystkich 16 językach.',
  },
  tr: {
    pair: 'Bu yapılandırılmış kurs mevcut açıklama dilinizle kullanılamıyor. AI pratiği kullanılmaya devam eder.',
    language: 'Yapılandırılmış kurslar bu hedef dil için henüz sunulmuyor. AI pratiği 16 dilin tamamında kullanılabilir.',
    preparing: 'Bu yapılandırılmış kurs hâlâ hazırlanıyor. AI pratiği 16 dilin tamamında kullanılabilir.',
  },
  id: {
    pair: 'Kursus terstruktur ini tidak tersedia dengan bahasa penjelasan Anda saat ini. Latihan AI tetap tersedia.',
    language: 'Kursus terstruktur belum tersedia untuk bahasa target ini. Latihan AI tetap tersedia dalam semua 16 bahasa.',
    preparing: 'Kursus terstruktur ini masih disiapkan. Latihan AI tetap tersedia dalam semua 16 bahasa.',
  },
  ru: {
    pair: 'Этот структурированный курс недоступен с выбранным языком объяснений. Практика с ИИ остаётся доступной.',
    language: 'Структурированные курсы пока недоступны для этого изучаемого языка. Практика с ИИ остаётся доступной на всех 16 языках.',
    preparing: 'Этот структурированный курс ещё готовится. Практика с ИИ остаётся доступной на всех 16 языках.',
  },
});

const COURSE_PREVIEW_LABEL = Object.freeze({
  en: 'Course preview',
  es: 'Vista previa del curso',
  pt: 'Prévia do curso',
  fr: 'Aperçu du cours',
  it: 'Anteprima del corso',
  de: 'Kursvorschau',
  ja: 'コースプレビュー',
  zh: '课程预览',
  ko: '코스 미리보기',
  ar: 'معاينة الدورة',
  hi: 'कोर्स पूर्वावलोकन',
  nl: 'Cursusvoorbeeld',
  pl: 'Podgląd kursu',
  tr: 'Kurs önizlemesi',
  id: 'Pratinjau kursus',
  ru: 'Предварительный просмотр курса',
});

const PUBLIC_AVAILABILITY_KEYS = [
  'heroSubtitle2026',
  'termsText',
  'emailTrialNote',
  'faqCatchA',
  'faq4A',
];

function removeCopySegment(value, segment) {
  if (typeof value !== 'string' || typeof segment !== 'string' || !segment) return value;
  return value
    .replaceAll(segment, '')
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/\s+([,.;:!?])/g, '$1')
    .trim();
}

function removeFlexibleCopySegment(value, segment) {
  const exact = removeCopySegment(value, segment);
  if (exact !== value) return exact;
  const tokens = segment.match(/[\p{L}\p{N}]+/gu) || [];
  if (tokens.length < 4) return value;
  const escaped = tokens.map((token) => token.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  const flexiblePunctuation = '[\\s\\p{P}\\p{S}]*';
  return String(value)
    .replace(new RegExp(escaped.join(flexiblePunctuation), 'giu'), '')
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/\s+([,.;:!?])/g, '$1')
    .trim();
}

export function applyCourseBetaCopy(dictionary, locale) {
  const copy = COURSE_BETA_COPY[locale];
  if (!copy) throw new Error(`course_beta_copy_missing:${locale}`);
  const legacyDisclosure = typeof dictionary.courseBeta?.body === 'string'
    ? dictionary.courseBeta.body
    : '';
  const removedDisclosure = REMOVED_COURSE_DISCLOSURES[locale];
  for (const key of PUBLIC_AVAILABILITY_KEYS) {
    if (typeof dictionary[key] === 'string') {
      dictionary[key] = removeFlexibleCopySegment(dictionary[key], copy.oldAvailability);
      dictionary[key] = removeFlexibleCopySegment(dictionary[key], legacyDisclosure);
      dictionary[key] = removeFlexibleCopySegment(dictionary[key], removedDisclosure);
    }
  }
  if (typeof dictionary.free?.body === 'string') {
    dictionary.free.body = removeFlexibleCopySegment(dictionary.free.body, copy.oldAvailability);
    dictionary.free.body = removeFlexibleCopySegment(dictionary.free.body, legacyDisclosure);
    dictionary.free.body = removeFlexibleCopySegment(dictionary.free.body, removedDisclosure);
  }
  delete dictionary.courseBeta;
  dictionary.learn ||= {};
  dictionary.learn.pairUnavailableBody = COURSE_UNAVAILABLE_COPY[locale].pair;
  dictionary.learn.languageUnavailableBody = COURSE_UNAVAILABLE_COPY[locale].language;
  dictionary.learn.contentUnavailableBody = COURSE_UNAVAILABLE_COPY[locale].preparing;
  dictionary.learn.coursePreview = COURSE_PREVIEW_LABEL[locale];
  delete dictionary.learn.editorialPreview;
  dictionary.how3Desc = NEUTRAL_PROGRESS_COPY[locale].how3Desc;
  dictionary.progress ||= {};
  dictionary.progress.skillSub = NEUTRAL_PROGRESS_COPY[locale].skillSub;
  return dictionary;
}

async function main() {
  const root = join(dirname(fileURLToPath(import.meta.url)), '..');
  for (const locale of Object.keys(COURSE_BETA_COPY)) {
    const path = join(root, 'i18n', `${locale}.json`);
    const dictionary = JSON.parse(await readFile(path, 'utf8'));
    applyCourseBetaCopy(dictionary, locale);
    await writeFile(path, `${JSON.stringify(dictionary, null, 2)}\n`);
  }
  const landingPath = join(root, 'script.js');
  let landingSource = await readFile(landingPath, 'utf8');
  for (const [locale, copy] of Object.entries(COURSE_BETA_COPY)) {
    landingSource = landingSource.replaceAll(copy.oldAvailability, '');
    for (const variant of LEGACY_AVAILABILITY_VARIANTS[locale] || []) {
      landingSource = landingSource.replaceAll(variant, '');
    }
  }
  await writeFile(landingPath, landingSource);
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  main().catch((error) => {
    console.error('[course-beta-copy] failed', error);
    process.exitCode = 1;
  });
}
