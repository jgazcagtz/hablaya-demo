import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// A supporter contribution unlocks AI practice-language switching. It never
// promises structured-course access. Keep this mapping as the source of truth
// for learner-visible donation copy in every interface language.
export const SUPPORTER_PRACTICE_COPY = Object.freeze({
  en: {
    claim: 'Thank you. AI practice tools and practice-language switching are now unlocked across all 16 languages.',
    lead: 'Donate US$1+ (USD) to unlock AI practice tools and switch your practice language among all 16 languages.',
    long: 'HablaYa stays free through optional Stripe donations. Donate US$1+ (USD) to unlock AI practice tools and practice-language switching across all 16 languages, and help cover AI and server costs. Structured courses are not included.',
    progress: 'Your progress uses AI voice, chat, pronunciation, and review tools. Optional Stripe donations help keep them available. Supporters unlock these AI practice tools and practice-language switching across all 16 languages; structured courses are not included.',
    signIn: 'Sign in to donate and unlock AI practice tools and practice-language switching across all 16 languages.',
    short: 'Unlock AI practice in 16 languages',
    cta: 'Donate US$1+ (USD) for AI practice',
  },
  es: {
    claim: 'Gracias. La práctica con IA y el cambio de idioma de práctica ya están desbloqueados en los 16 idiomas.',
    lead: 'Dona US$1+ (USD) para desbloquear las herramientas de práctica con IA y cambiar el idioma de práctica entre los 16 idiomas.',
    long: 'HablaYa sigue siendo gratis gracias a donaciones opcionales por Stripe. Dona US$1+ (USD) para desbloquear las herramientas de práctica con IA y el cambio de idioma de práctica entre los 16 idiomas, y ayudar a cubrir los costos de IA y servidores. Los cursos estructurados no están incluidos.',
    progress: 'Tu progreso usa herramientas de voz con IA, chat, pronunciación y repaso. Las donaciones opcionales por Stripe ayudan a mantenerlas disponibles. Quienes colaboran desbloquean estas herramientas de práctica con IA y el cambio de idioma de práctica entre los 16 idiomas; los cursos estructurados no están incluidos.',
    signIn: 'Inicia sesión para donar y desbloquear las herramientas de práctica con IA y el cambio de idioma de práctica entre los 16 idiomas.',
    short: 'Desbloquear práctica con IA en 16 idiomas',
    cta: 'Dona US$1+ (USD) para práctica con IA',
  },
  pt: {
    claim: 'Obrigado. A prática com IA e a troca do idioma de prática agora estão desbloqueadas nos 16 idiomas.',
    lead: 'Doe US$1+ (USD) para desbloquear as ferramentas de prática com IA e trocar o idioma de prática entre os 16 idiomas.',
    long: 'O HablaYa continua grátis graças a doações opcionais pelo Stripe. Doe US$1+ (USD) para desbloquear as ferramentas de prática com IA e a troca do idioma de prática entre os 16 idiomas, e ajudar a cobrir os custos de IA e servidores. Os cursos estruturados não estão incluídos.',
    progress: 'Seu progresso usa ferramentas de voz com IA, chat, pronúncia e revisão. Doações opcionais pelo Stripe ajudam a mantê-las disponíveis. Quem apoia desbloqueia essas ferramentas de prática com IA e a troca do idioma de prática entre os 16 idiomas; os cursos estruturados não estão incluídos.',
    signIn: 'Entre para doar e desbloquear as ferramentas de prática com IA e a troca do idioma de prática entre os 16 idiomas.',
    short: 'Desbloquear prática com IA em 16 idiomas',
    cta: 'Doe US$1+ (USD) para prática com IA',
  },
  fr: {
    claim: 'Merci. Les outils de pratique avec l’IA et le changement de langue de pratique sont désormais accessibles dans les 16 langues.',
    lead: 'Donnez US$1+ (USD) pour débloquer les outils de pratique avec l’IA et changer de langue de pratique parmi les 16 langues.',
    long: 'HablaYa reste gratuit grâce aux dons optionnels via Stripe. Donnez US$1+ (USD) pour débloquer les outils de pratique avec l’IA et le changement de langue de pratique parmi les 16 langues, et contribuer aux coûts de l’IA et des serveurs. Les cours structurés ne sont pas inclus.',
    progress: 'Votre progression utilise des outils de voix avec l’IA, de chat, de prononciation et de révision. Les dons optionnels via Stripe aident à les maintenir disponibles. Les personnes qui soutiennent HablaYa débloquent ces outils de pratique avec l’IA et le changement de langue de pratique parmi les 16 langues ; les cours structurés ne sont pas inclus.',
    signIn: 'Connectez-vous pour faire un don et débloquer les outils de pratique avec l’IA et le changement de langue de pratique parmi les 16 langues.',
    short: 'Débloquer la pratique avec l’IA en 16 langues',
    cta: 'Donnez US$1+ (USD) pour la pratique avec l’IA',
  },
  it: {
    claim: 'Grazie. Ora puoi usare gli strumenti di pratica con l’IA e cambiare lingua di pratica tra tutte e 16 le lingue.',
    lead: 'Dona US$1+ (USD) per sbloccare gli strumenti di pratica con l’IA e cambiare lingua di pratica tra tutte e 16 le lingue.',
    long: 'HablaYa resta gratuito grazie alle donazioni facoltative tramite Stripe. Dona US$1+ (USD) per sbloccare gli strumenti di pratica con l’IA e il cambio della lingua di pratica tra tutte e 16 le lingue, e contribuire ai costi dell’IA e dei server. I corsi strutturati non sono inclusi.',
    progress: 'I tuoi progressi usano strumenti di voce con IA, chat, pronuncia e ripasso. Le donazioni facoltative tramite Stripe aiutano a mantenerli disponibili. Chi sostiene HablaYa sblocca questi strumenti di pratica con l’IA e il cambio della lingua di pratica tra tutte e 16 le lingue; i corsi strutturati non sono inclusi.',
    signIn: 'Accedi per donare e sbloccare gli strumenti di pratica con l’IA e il cambio della lingua di pratica tra tutte e 16 le lingue.',
    short: 'Sblocca la pratica con l’IA in 16 lingue',
    cta: 'Dona US$1+ (USD) per la pratica con l’IA',
  },
  de: {
    claim: 'Danke. KI-Übungstools und der Wechsel der Übungssprache sind jetzt für alle 16 Sprachen freigeschaltet.',
    lead: 'Spende US$1+ (USD), um KI-Übungstools freizuschalten und bei der Übung zwischen allen 16 Sprachen zu wechseln.',
    long: 'HablaYa bleibt durch freiwillige Spenden über Stripe kostenlos. Spende US$1+ (USD), um KI-Übungstools und den Wechsel der Übungssprache zwischen allen 16 Sprachen freizuschalten und die KI- und Serverkosten mitzutragen. Strukturierte Kurse sind nicht enthalten.',
    progress: 'Dein Fortschritt nutzt KI-Stimme, Chat, Aussprache und Wiederholungstools. Freiwillige Spenden über Stripe helfen, sie verfügbar zu halten. Unterstützende schalten diese KI-Übungstools und den Wechsel der Übungssprache zwischen allen 16 Sprachen frei; strukturierte Kurse sind nicht enthalten.',
    signIn: 'Melde dich an, um zu spenden und KI-Übungstools sowie den Wechsel der Übungssprache zwischen allen 16 Sprachen freizuschalten.',
    short: 'KI-Übung in 16 Sprachen freischalten',
    cta: 'US$1+ (USD) für KI-Übung spenden',
  },
  ja: {
    claim: 'ありがとうございます。AI練習ツールが利用可能になり、16言語から練習言語を切り替えられるようになりました。',
    lead: 'US$1+ (USD)を寄付すると、AI練習ツールが利用可能になり、16言語から練習言語を切り替えられます。',
    long: 'HablaYaは、Stripeを通じた任意の寄付に支えられ、無料で提供されています。US$1+ (USD)を寄付すると、AI練習ツールを利用でき、16言語から練習言語を切り替えられます。また、AIとサーバーの費用を支援できます。体系的なコースは対象外です。',
    progress: '学習の進捗には、AI音声、チャット、発音、復習ツールが使われます。Stripeを通じた任意の寄付は、これらの提供を支えます。サポーターは、これらのAI練習ツールを利用でき、16言語から練習言語を切り替えられます。体系的なコースは対象外です。',
    signIn: 'ログインして寄付すると、AI練習ツールが利用可能になり、16言語から練習言語を切り替えられます。',
    short: '16言語のAI練習を利用する',
    cta: 'US$1+ (USD)を寄付してAI練習を利用',
  },
  zh: {
    claim: '谢谢。AI 练习工具以及在全部 16 种语言之间切换练习语言的权限现已解锁。',
    lead: '捐赠 US$1+ (USD)，即可解锁 AI 练习工具，并可在全部 16 种语言之间切换练习语言。',
    long: 'HablaYa 依靠通过 Stripe 进行的自愿捐赠保持免费。捐赠 US$1+ (USD)，即可解锁 AI 练习工具，并可在全部 16 种语言之间切换练习语言，同时帮助支付 AI 和服务器费用。不包含结构化课程。',
    progress: '你的学习进度会使用 AI 语音、聊天、发音和复习工具。通过 Stripe 进行的自愿捐赠可帮助这些工具持续可用。支持者可解锁这些 AI 练习工具，并在全部 16 种语言之间切换练习语言；不包含结构化课程。',
    signIn: '登录后捐赠，即可解锁 AI 练习工具，并在全部 16 种语言之间切换练习语言。',
    short: '解锁 16 种语言的 AI 练习',
    cta: '捐赠 US$1+ (USD) 解锁 AI 练习',
  },
  ko: {
    claim: '감사합니다. AI 연습 도구와 16개 언어 간 연습 언어 전환이 잠금 해제되었습니다.',
    lead: 'US$1+ (USD)를 기부하면 AI 연습 도구와 16개 언어 간 연습 언어 전환이 잠금 해제됩니다.',
    long: 'HablaYa는 Stripe를 통한 선택 기부 덕분에 무료로 유지됩니다. US$1+ (USD)를 기부하면 AI 연습 도구와 16개 언어 간 연습 언어 전환이 잠금 해제되며 AI와 서버 비용을 지원할 수 있습니다. 구조화된 코스는 포함되지 않습니다.',
    progress: '학습 진도에는 AI 음성, 채팅, 발음, 복습 도구가 사용됩니다. Stripe를 통한 선택 기부는 이러한 도구를 계속 제공하는 데 도움이 됩니다. 후원자는 이 AI 연습 도구와 16개 언어 간 연습 언어 전환을 잠금 해제할 수 있으며, 구조화된 코스는 포함되지 않습니다.',
    signIn: '로그인하고 기부하면 AI 연습 도구와 16개 언어 간 연습 언어 전환이 잠금 해제됩니다.',
    short: '16개 언어 AI 연습 잠금 해제',
    cta: 'US$1+ (USD) 기부하고 AI 연습 열기',
  },
  ar: {
    claim: 'شكرًا لك. فُتحت أدوات التدريب بالذكاء الاصطناعي وإمكانية تبديل لغة التدريب بين اللغات الـ16 كلها.',
    lead: 'تبرّع بمبلغ US$1+ (USD) لفتح أدوات التدريب بالذكاء الاصطناعي والتبديل بين اللغات الـ16 كلها كلغة للتدريب.',
    long: 'يبقى HablaYa مجانيًا بفضل التبرعات الاختيارية عبر Stripe. تبرّع بمبلغ US$1+ (USD) لفتح أدوات التدريب بالذكاء الاصطناعي وإمكانية تبديل لغة التدريب بين اللغات الـ16 كلها، وللمساعدة في تغطية تكاليف الذكاء الاصطناعي والخوادم. لا يشمل ذلك الدورات المنظمة.',
    progress: 'يستخدم تقدمك أدوات الصوت بالذكاء الاصطناعي والدردشة والنطق والمراجعة. تساعد التبرعات الاختيارية عبر Stripe على إبقائها متاحة. يفتح الداعمون أدوات التدريب هذه وإمكانية تبديل لغة التدريب بين اللغات الـ16 كلها؛ ولا يشمل ذلك الدورات المنظمة.',
    signIn: 'سجّل الدخول للتبرع وفتح أدوات التدريب بالذكاء الاصطناعي وإمكانية تبديل لغة التدريب بين اللغات الـ16 كلها.',
    short: 'فتح تدريب الذكاء الاصطناعي بـ16 لغة',
    cta: 'تبرّع بـ US$1+ (USD) لفتح تدريب الذكاء الاصطناعي',
  },
  hi: {
    claim: 'धन्यवाद। AI अभ्यास टूल और सभी 16 भाषाओं के बीच अभ्यास भाषा बदलने की सुविधा अब अनलॉक है।',
    lead: 'AI अभ्यास टूल और सभी 16 भाषाओं के बीच अभ्यास भाषा बदलने की सुविधा अनलॉक करने के लिए US$1+ (USD) दान करें।',
    long: 'HablaYa वैकल्पिक Stripe दान की मदद से मुफ्त रहता है। AI अभ्यास टूल और सभी 16 भाषाओं के बीच अभ्यास भाषा बदलने की सुविधा अनलॉक करने और AI व सर्वर की लागत में मदद करने के लिए US$1+ (USD) दान करें। संरचित पाठ्यक्रम इसमें शामिल नहीं हैं।',
    progress: 'आपकी प्रगति AI आवाज़, चैट, उच्चारण और समीक्षा टूल का उपयोग करती है। वैकल्पिक Stripe दान इन्हें उपलब्ध रखने में मदद करते हैं। सहयोगी ये AI अभ्यास टूल और सभी 16 भाषाओं के बीच अभ्यास भाषा बदलने की सुविधा अनलॉक करते हैं; संरचित पाठ्यक्रम इसमें शामिल नहीं हैं।',
    signIn: 'दान करने और AI अभ्यास टूल व सभी 16 भाषाओं के बीच अभ्यास भाषा बदलने की सुविधा अनलॉक करने के लिए साइन इन करें।',
    short: '16 भाषाओं में AI अभ्यास अनलॉक करें',
    cta: 'AI अभ्यास के लिए US$1+ (USD) दान करें',
  },
  nl: {
    claim: 'Bedankt. AI-oefentools en wisselen van oefentaal zijn nu voor alle 16 talen ontgrendeld.',
    lead: 'Doneer US$1+ (USD) om AI-oefentools te ontgrendelen en tussen alle 16 oefentalen te wisselen.',
    long: 'HablaYa blijft gratis dankzij optionele donaties via Stripe. Doneer US$1+ (USD) om AI-oefentools en het wisselen van oefentaal tussen alle 16 talen te ontgrendelen en bij te dragen aan AI- en serverkosten. Gestructureerde cursussen zijn niet inbegrepen.',
    progress: 'Je voortgang gebruikt AI-stem, chat, uitspraak en herhalingstools. Optionele donaties via Stripe helpen ze beschikbaar te houden. Supporters ontgrendelen deze AI-oefentools en het wisselen van oefentaal tussen alle 16 talen; gestructureerde cursussen zijn niet inbegrepen.',
    signIn: 'Log in om te doneren en AI-oefentools plus het wisselen van oefentaal tussen alle 16 talen te ontgrendelen.',
    short: 'AI-oefening in 16 talen ontgrendelen',
    cta: 'Doneer US$1+ (USD) voor AI-oefening',
  },
  pl: {
    claim: 'Dziękujemy. Narzędzia do ćwiczeń z AI i zmiana języka ćwiczeń są teraz odblokowane we wszystkich 16 językach.',
    lead: 'Przekaż US$1+ (USD), aby odblokować narzędzia do ćwiczeń z AI i przełączać język ćwiczeń między wszystkimi 16 językami.',
    long: 'HablaYa pozostaje bezpłatna dzięki dobrowolnym darowiznom przez Stripe. Przekaż US$1+ (USD), aby odblokować narzędzia do ćwiczeń z AI i zmianę języka ćwiczeń między wszystkimi 16 językami oraz pomóc pokryć koszty AI i serwerów. Ustrukturyzowane kursy nie są objęte tym dostępem.',
    progress: 'Twoje postępy korzystają z głosu AI, czatu, wymowy i narzędzi do powtórek. Dobrowolne darowizny przez Stripe pomagają utrzymać ich dostępność. Osoby wspierające odblokowują te narzędzia do ćwiczeń z AI i zmianę języka ćwiczeń między wszystkimi 16 językami; ustrukturyzowane kursy nie są objęte tym dostępem.',
    signIn: 'Zaloguj się, aby przekazać darowiznę i odblokować narzędzia do ćwiczeń z AI oraz zmianę języka ćwiczeń między wszystkimi 16 językami.',
    short: 'Odblokuj ćwiczenia z AI w 16 językach',
    cta: 'Przekaż US$1+ (USD) na ćwiczenia z AI',
  },
  tr: {
    claim: 'Teşekkürler. Yapay zekâ pratik araçları ve 16 dil arasında pratik dili değiştirme özelliği artık kullanılabilir.',
    lead: 'US$1+ (USD) bağış yaparak yapay zekâ pratik araçlarını açabilir ve pratik dilini 16 dil arasında değiştirebilirsin.',
    long: 'HablaYa, Stripe üzerinden yapılan isteğe bağlı bağışlar sayesinde ücretsiz kalır. US$1+ (USD) bağış yaparak yapay zekâ pratik araçlarını ve 16 dil arasında pratik dili değiştirme özelliğini açabilir, yapay zekâ ve sunucu giderlerine destek olabilirsin. Yapılandırılmış kurslar buna dahil değildir.',
    progress: 'İlerlemen yapay zekâ sesi, sohbet, telaffuz ve tekrar araçlarını kullanır. Stripe üzerinden yapılan isteğe bağlı bağışlar bunları kullanılabilir tutmaya yardımcı olur. Destekçiler bu yapay zekâ pratik araçlarını ve 16 dil arasında pratik dili değiştirme özelliğini açar; yapılandırılmış kurslar buna dahil değildir.',
    signIn: 'Bağış yapmak, yapay zekâ pratik araçlarını ve 16 dil arasında pratik dili değiştirme özelliğini açmak için oturum aç.',
    short: '16 dilde yapay zekâ pratiğini aç',
    cta: 'Yapay zekâ pratiği için US$1+ (USD) bağış yap',
  },
  id: {
    claim: 'Terima kasih. Alat latihan AI dan pergantian bahasa latihan kini terbuka untuk semua 16 bahasa.',
    lead: 'Donasikan US$1+ (USD) untuk membuka alat latihan AI dan mengganti bahasa latihan di antara semua 16 bahasa.',
    long: 'HablaYa tetap gratis berkat donasi opsional melalui Stripe. Donasikan US$1+ (USD) untuk membuka alat latihan AI dan pergantian bahasa latihan di antara semua 16 bahasa, serta membantu menutup biaya AI dan server. Kursus terstruktur tidak termasuk.',
    progress: 'Progres Anda menggunakan suara AI, chat, pelafalan, dan alat ulasan. Donasi opsional melalui Stripe membantu agar semuanya tetap tersedia. Pendukung membuka alat latihan AI ini dan pergantian bahasa latihan di antara semua 16 bahasa; kursus terstruktur tidak termasuk.',
    signIn: 'Masuk untuk berdonasi dan membuka alat latihan AI serta pergantian bahasa latihan di antara semua 16 bahasa.',
    short: 'Buka latihan AI dalam 16 bahasa',
    cta: 'Donasi US$1+ (USD) untuk latihan AI',
  },
  ru: {
    claim: 'Спасибо. Инструменты практики с ИИ и переключение языка практики теперь доступны для всех 16 языков.',
    lead: 'Пожертвуйте US$1+ (USD), чтобы открыть инструменты практики с ИИ и переключать язык практики между всеми 16 языками.',
    long: 'HablaYa остаётся бесплатной благодаря добровольным пожертвованиям через Stripe. Пожертвуйте US$1+ (USD), чтобы открыть инструменты практики с ИИ и переключение языка практики между всеми 16 языками, а также помочь покрыть расходы на ИИ и серверы. Структурированные курсы не входят в это предложение.',
    progress: 'Ваш прогресс использует ИИ-озвучивание, чат, произношение и инструменты повторения. Добровольные пожертвования через Stripe помогают сохранять их доступными. Поддержавшие проект открывают эти инструменты практики с ИИ и переключение языка практики между всеми 16 языками; структурированные курсы не входят в это предложение.',
    signIn: 'Войдите, чтобы пожертвовать и открыть инструменты практики с ИИ и переключение языка практики между всеми 16 языками.',
    short: 'Открыть практику с ИИ на 16 языках',
    cta: 'Пожертвуйте US$1+ (USD) для практики с ИИ',
  },
});

export function applySupporterPracticeCopy(dictionary, language) {
  const copy = SUPPORTER_PRACTICE_COPY[language];
  if (!copy) throw new Error(`supporter_practice_copy_missing_${language}`);
  dictionary.support = {
    ...(dictionary.support || {}),
    claimMatched: copy.claim,
    unlockLead: copy.lead,
    unlockLanguagesToast: copy.lead,
    settingsBody: copy.long,
    modalBody: copy.long,
    impactBody: copy.long,
    progressBody: copy.progress,
    homeBannerBody: copy.long,
    homeBannerBodyStripe: copy.long,
    modalBodyStripe: copy.long,
    impactBodyStripe: copy.long,
    progressBodyStripe: copy.progress,
    signInToDonate: copy.signIn,
    donateUnlock: copy.cta,
    unlockLanguagesShort: copy.short,
  };
  return dictionary;
}

export function updateSupporterPracticeDictionaries(root = process.cwd()) {
  for (const language of Object.keys(SUPPORTER_PRACTICE_COPY)) {
    const file = path.join(root, 'i18n', `${language}.json`);
    const dictionary = JSON.parse(fs.readFileSync(file, 'utf8'));
    applySupporterPracticeCopy(dictionary, language);
    fs.writeFileSync(file, `${JSON.stringify(dictionary, null, 2)}\n`, 'utf8');
  }
}

const invokedPath = process.argv[1] ? path.resolve(process.argv[1]) : '';
if (invokedPath && fileURLToPath(import.meta.url) === invokedPath) {
  updateSupporterPracticeDictionaries();
  console.log(`Scoped supporter copy in ${Object.keys(SUPPORTER_PRACTICE_COPY).length} locale dictionaries.`);
}
