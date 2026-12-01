import { t } from '/i18n/index.js';

function escapeHtml(value) {
  return String(value || '').replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));
}

// Static internal promotions: no third-party script, cookies or learner data.
export function partnerPromosHTML() {
  return `<aside class="partner-promos ui-card glass" aria-label="${escapeHtml(t('partners.label') || 'Internal promotions')}">
    <p class="partner-promos-label" data-i18n="partners.label">${escapeHtml(t('partners.label') || 'Internal promotions')}</p>
    <div class="partner-promos-grid">
      ${[
        ['zentix', 'Zentix', 'https://zentixchatbot.cloud/'],
        ['minitiendai', 'MiniTiendAI', 'https://minitiendai.com/'],
      ].map(([id, name, href]) => `<a class="partner-promo" href="${href}" target="_blank" rel="sponsored noopener noreferrer">
        <strong>${name}</strong>
        <span data-i18n="partners.${id}">${escapeHtml(t(`partners.${id}`))}</span>
        <span class="partner-promo-cta" data-i18n="partners.visit">${escapeHtml(t('partners.visit') || 'Explore (opens a new tab)')}</span>
      </a>`).join('')}
    </div>
  </aside>`;
}
