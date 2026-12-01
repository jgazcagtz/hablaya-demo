import { registerTranslation } from '../../node_modules/@awesome.me/webawesome/dist/utilities/localize.js';

// Web Awesome 3.2.1 omits Korean. Register the strings used by our bounded
// dialog/drawer/dropdown adapter through the vendor's supported public API.
// Values match HABLAYA's Korean common.dismiss/common.loading translations.
const translation = { $code: 'ko', $name: '한국어', $dir: 'ltr', close: '닫기', loading: '로드 중…' };
registerTranslation(translation);
export default translation;
