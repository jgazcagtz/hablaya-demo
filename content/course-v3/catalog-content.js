// Reviewed material is intentionally separate from the structural generator.
// A target/level override may materialize vocabulary, readings, listening
// scripts, localized directions, and review records without changing stable IDs.
//
// Shape:
// {
//   es: {
//     A0: {
//       review: { status, linguistReviewedBy, publishedBy },
//       chapters: {
//         "a0-sounds-script": {
//           review,
//           vocabulary: { "<vocabulary-id>": { surface, meaning, example, audioText } },
//           readings: { "<reading-id>": { title, text, ... } },
//           listenings: { "<listening-id>": { title, transcript, audioText, ... } },
//           lessons: { "<lesson-id>": { title, description, ... } }
//         }
//       }
//     }
//   }
// }
//
import {
  EN_ES_COURSE_V3_CONTENT_OVERRIDES,
  EN_ES_COURSE_V3_LOCALE_OVERRIDES,
} from './en-es-content.js';

// English and Spanish now have a complete materialized A0-C2 AI-authored beta
// slice. Its review records deliberately remain `automated_pass`; no human
// linguist or publisher attribution is inferred by the compiler.
export const COURSE_V3_CONTENT_OVERRIDES = EN_ES_COURSE_V3_CONTENT_OVERRIDES;

// Target/native-language overlays are separate so a learner downloads only the
// active explanatory language pair. Keys may be nested as [target][native] or
// stored as "target:native".
export const COURSE_V3_LOCALE_OVERRIDES = EN_ES_COURSE_V3_LOCALE_OVERRIDES;
