# HablaYa learner experience audit and implementation

Date: 2026-09-08 (Mexico City). Baseline checkout: `3f4eae907687e8fe77691e4163f4106f5287094e`, branch `main`.

## Scope and evidence

The requested audit, plan and local implementation cover the existing language-learning product, preserving its identity, learning content, authentication, provider integrations and release gates. No framework/library migration is justified. The stack is native HTML/CSS/ES modules, prefixed Tailwind v4, bounded Web Awesome components, Firebase and Vercel APIs. `style.css` and `experience.css` are split into production surface/route/mode assets by the existing build. `design-tokens.css` owns shared semantics; `course-v3.css` owns Course/Library/Lesson presentation.

Eight independent audit agents actually ran (responsive, learner journey, hierarchy, typography, color, motion, accessibility, design system). The tool rejected further agent creation with `agent thread limit reached`. The motion agent then performed a separate performance audit pass; the coordinating agent performed a separate current-source competitive benchmarking pass. This is **eight agents and ten audit areas**, not ten independent agents. Audits were read-only and agents did not review one another's findings before reporting. Implementation began only after synthesis and presentation of the plan.

Existing SEO changes, `.gitattributes` changes and browser-profile folders predate this work and are excluded. No commit, push, deployment, Firebase mutation or experience-cohort activation is part of this delivery.

Evidence labels: **S** source-confirmed; **B** rendered browser evidence; **C** calculated contrast; **H** hypothesis/UX judgment; **U** unverified device/provider behavior. Source line numbers below refer to the baseline, before implementation.

The initial `npm run test:responsive-dashboard` passed 10 cases (31 other cases skipped by that group's filter). Baseline screenshots are in `output/playwright/ux-dist-before-*.png`. They use the existing production-build assets and synthetic learner fixtures. These static fixtures do not prove authenticated persistence or live provider operation. Direct source-mode `/app.html` cannot resolve the bare Firebase import; built app testing is required. Full local sign-in also depends on public Firebase configuration.

## Existing learner journey

| Stage | Actual route / behavior |
|---|---|
| Acquisition and sign-in | Public landing/practice handoff → Firebase authentication → app boot |
| Onboarding | Confirmed missing plan → `#onboarding`: languages → A0 self-start or placement → goals/dialect/time → plan handoff |
| Daily direction | `#today`, via Home: ranked next action, due review, progress and optional discovery |
| Structured study | `#learn?tab=course|library` → `#lesson?...`; separate Course V3 gate and beta disclosure |
| Conversation | `#talk?mode=text|voice`, preserving course/attempt context where provided |
| Practice | `#practice`: missions, mixed practice/mastery, scenarios, quick games; `#vocab` for saved/due words |
| Reflection/account | `#you?tab=progress|settings`, leagues nested within Progress |

Experience V3 is a separate server-configured cohort (`lib/experience-release.js`, `app/lib/experience.js`). Both default and `data-experience="next"` must remain usable. Existing five-destination navigation, A0 option, honest loading/error states, course-bound practice, server-owned grading and beta disclosures are strengths to retain.

## Consolidated findings

Effort is relative: S = bounded component repair; M = several coordinated states/tests; L = persistence/API or architectural work. Priority P1 blocks access or loses work; P2 materially harms usability/readability; P3 is lower-impact maintenance. A recommended fix is not automatically a claim of implementation; the final validation report records actual delivery.

| ID | Priority/evidence | Screen, baseline evidence and impact | Recommended fix | Effort / dependencies |
|---|---|---|---|---|
| L1 | P1 S | `lesson.js:853,620,1015,1124,1269`: full stage replacement erases drafts during hints/audio/error recovery | Preserve per-exercise response, selection and focus across repaint | M; lesson state and mounted tests |
| L2 | P2 S | `lesson.js:507,763,805,1149`: previous feedback appears beneath next exercise; final feedback disappears | Stable reviewed-question state, explicit continuation, final feedback before completion | M; L1, grading contracts |
| L3 | P2 S | `lesson.js:735,836,873`: server-ranked completion action competes with footer primary Next | One primary completion action; secondary course navigation | S; completion/repair/preview states |
| O1 | P2 S | `onboarding.js:203,508,576`: changing target retains another language's placement | Bind/invalidate placement on target change and restored state | S; storage version, A0 flow |
| A1 | P1 S | `wordTokenizer.js:63`, `chat.js:2069`, `wordPopover.js:55`: pointer-only word explanations and no dialog focus handoff | Keyboard-operable word exploration and popover focus/return | M; tokenizer, Chat and native semantics |
| A2 | P2 S | `langPicker.js:103,183`: selected state is visual only and noncompact repaint loses focus | Programmatic selection and focused-tile restoration | S; onboarding and Chat pickers |
| R1 | P2 S/B | `style.css:615,3109` applies public section padding to learner sections; nested mobile Lesson content is unnecessarily narrow. Today child right edge 386px exceeds its 375px main container at 390px desktop viewport | Scope public section defaults; contain dashboard widths in parent | M; CSS splitter, all learner routes |
| R2 | P2 S | `style.css:9253-9262,9383`: Café keeps a 540px minimum on short screens | Available-height conversation with independently scrolling transcript | S/M; active scenario fixture |
| R3 | P2 S | `style.css:9264`, `cafe.js:647`: unconstrained header/custom 80-character topic | Minmax grid, wrapping and compact controls | S; R2, RTL/long topic |
| R4 | P2 S/U | `composer.js:277-287`: visual-viewport shift has no focus or scale guard | Distinguish keyboard and zoom; reserve usable conversation space | M; real iOS/Android verification remains required |
| R5 | P3 S | `nativeOverlay.js:58-66`: fallback menu positions only once | Reposition on viewport change with lifecycle cleanup | S; fallback menu fixture |
| T1 | P2 S | `style.css:4381`: language capability labels 0.58rem/uppercase/nowrap | Readable wrapping semantic labels | S; long translations/zoom |
| T2 | P2 S | `style.css:32025,32081,32110`: mobile status/tab labels 0.69–0.72rem, line-height 1.08 | Shared label tokens, natural row growth | M; Home/You and small-width matrix |
| C1 | P2 S/C | `course-v3.css:8-10,453`, `style.css:8595,9030`: light success/review labels use low-contrast decorative green/amber (1.74:1 / 2.15:1 on white) | Canonical semantic text colors for statuses and exercise feedback | S/M; light/dark/OLED |
| C2 | P2 S/C | `experience.css:38,311`: next form border contrasts only 1.15–1.53:1 on adjacent surfaces | Strong border token for interactive fields | S; computed field states |
| D1 | P2 S | `home.js:1614`: earned reward uses undefined `ui-btn ui-btn-primary` | Established `.btn.btn-primary` component | S; earned-reward state |
| D2 | P2 S | `experience.css:34`, `style.css:19137`: next learner CTA colors diverge from its semantic action | Map existing primary variants to next action/hover tokens | S; all learner CTA states |
| H1 | P2 H/B | Learn header/overview/beta/tabs/levels precede Resume; mobile screenshot shows no lesson action in first viewport | Compact orientation while retaining beta information and learning navigation | M; Learn states and actual content |
| H2 | P2 H | `lesson.js:853,289`: several guidance blocks before learning content | Reduce incidental spacing; preserve essential teaching, review optional disclosure separately | M; pedagogical content dependency |
| H3 | P2 S/H | `practice.js:718`, `style.css:33817,34225`: three mobile mission cards retain 210px minima | Compact mobile mission rows with prominent active state | S/M; mission continuation and text wrapping |
| M1 | P2 S | `composer.js:63`, `cinemaStage.js:69`: pointer motion ignores in-app reduced-motion setting | Shared combined preference, reactive cleanup | S/M; OS and app toggles |
| M2 | P2 S | `lesson.js:1257`: explicit smooth scroll ignores reduced motion | Preference-aware scroll behavior | S; keyboard focus |
| M3 | P2 S | `toast.js:19-29`: stack trimming removes unresolved or focused Retry notices | Protect persistent/actionable/focused notices | S/M; timer and dismissal lifecycle |
| P1 | P2 S | `talk.js:69-103`: JS prefetch omits selected mode CSS until mount | Inactive style preload on intent, preserving mode switch guards | S; manifest and mode stylesheet state |
| P2 | P2 S/H | `messageBubble.js:114,222`: growing Markdown is rebuilt each streaming frame | Measure long replies before considering incremental parsing | M; renderer fidelity and tokenization |
| F1 | P2 S | `practice.js:1487,1030,2115,2227`: unfinished mixed/mastery responses lost on route exit | Durable user/language/attempt checkpoint with server revalidation | L; attempt retrieval/expiry contracts |
| D3 | P3 S | `experience.css:115,137,181,256`: Voice presentation depends on deep legacy selectors | Progressive focused-Voice ownership cleanup | M; broad voice regression cost |

R1 reconciles the apparent conflict between passing overflow tests and visibly clipped content: document-level overflow alone does not detect content clipped by an inner container. Add parent containment and useful content-width assertions. H2 is treated as layout polish, not authorization to remove pedagogical guidance. F1, D3 and incremental streaming changes need separate architecture/measurement evidence; keep them in the residual backlog rather than introducing unsafe persistence or parser rewrites during visual work.

## Current competitive benchmark (audit area 10)

Sources were retrieved during this run; this is a documentation benchmark, not a hands-on authenticated competitor comparison or a claim of equivalent learning outcomes.

| Source | Verified pattern | Application to HablaYa |
|---|---|---|
| [Duolingo Practice tab](https://blog.duolingo.com/guide-to-duolingo-practice-hub/) (2026 article) | On-demand listening, speaking, mistakes and vocabulary practice; in-lesson explanations | Keep practice modes discoverable and corrections attached to learner actions |
| [Duolingo lesson review](https://blog.duolingo.com/how-to-review-lessons-on-duolingo/) (older guidance, still accessible) | Current place plus navigable earlier sections and CEFR context | Preserve course/library/level browsing while emphasizing continuation |
| [Babbel Speak](https://support.babbel.com/hc/en-us/articles/25875402999826-Babbel-Speak) | Scenario task preview, optional repeat/slow/translation/hints, feedback after conversation | Keep task context and learner-controlled help; do not interrupt or erase answers |
| [Busuu Study Plan](https://help.busuu.com/hc/en-us/articles/16097312171153-What-s-a-Study-Plan-How-do-I-make-one) (updated July 2026) | Explicit goal, schedule and progress, editable preferences | Preserve existing goal/placement/progress coherence |
| [WCAG 2.2 contrast](https://www.w3.org/WAI/WCAG22/Understanding/contrast-minimum.html), [target size](https://www.w3.org/WAI/WCAG22/Understanding/target-size-minimum.html) | Normal text contrast 4.5:1; AA target minimum 24 CSS px with exceptions | Verify semantic color pairs and keyboard access; retain HablaYa's stronger 44px primary-control convention |

No proprietary assets or branded competitor layouts are copied. These patterns justify reduced friction and readable feedback, not a new mascot, decorative animation or framework.

## Implementation work packages (presented before source edits)

| Package / order | Files and approach | Acceptance / validation | Regression risk |
|---|---|---|---|
| W1 Learning integrity | `app/views/lesson.js`, focused state/helper and mounted tests: draft/focus preservation, review feedback, labelled inputs, single primary completion | Type/select → hint/audio/error retains answer; correct/retry/final feedback stays with question; completion honors server next action; keyboard operates labels/continue | Attempt changes must clear stale drafts; do not alter grading/progress authority |
| W2 Access and orientation | `onboarding.js`, `langPicker.js`, tokenizer/popover/Chat: language-bound placement and accessible selection/word help | Back/change target invalidates old placement; A0 and same-target restore work; selected tile retains focus; word explanation opens/closes with keyboard and restores focus | Preserve pointer selection and multilingual segmentation; no authentication change |
| W3 Responsive design and semantics | `design-tokens.css`, `style.css`, `course-v3.css`, `experience.css`, `home.js`: fix section ownership, parent width, readable labels/statuses, compact Learn/Practice/Café, consistent gated CTA | 320/390/768/1440 and short landscape contained; ordinary desktop scrollbar also tested; real content width improves; 200% text/RTL wraps; beta/actions remain present; both gates/themes | Broad CSS cascade; use source owners, inspect production split, no activation of next |
| W4 Motion/feedback/viewport | Composer, cinema stage, motion helper, toast and native overlays | Both reduced-motion sources respected; persistent Retry survives toast bursts; menus reposition; keyboard simulation does not react to pinch zoom; cleanup on unmount | Real soft-keyboard/browser UI is not fully emulated; retain device test limitation |
| W5 Delivery/performance | `talk.js`, regression tests and docs: selected mode CSS prefetch; build and artifact audit | Prefetch does not enable wrong mode CSS; unchanged release gate; all production budgets pass; compare asset totals and screenshots | Avoid cascade activation during intent preload; static budgets are not field INP/LCP |

Validation proceeds with focused behavior tests, complete non-browser suite, CSS/strict/i18n/toolchain/access-policy/content audits, production build/performance budgets, grouped responsive browser checks and mounted Chat/Voice tests. No standalone lint or typecheck script exists; use the repository's available audits and esbuild build instead of claiming those commands ran. New tests should protect user-observable failure modes rather than mirror implementation strings.

## Final evidence

Implementation results, exact commands, before/after measurements and remaining limitations are recorded in `2026-09-08-validation.md` at completion.
