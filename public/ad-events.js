// Forward ad impressions to GA4 as `ad_impression` events.
//
// Mediavine's Journey wrapper renders ads via Prebid.js (page-level GPT is
// never initialized), so the primary hook is Prebid's adRenderSucceeded —
// one event per ad actually rendered, which is what impression counts mean.
// The GPT impressionViewable hook stays as a no-op fallback in case their
// stack ever routes through page-level GPT.

(function () {
  function report(params) {
    if (typeof gtag === 'function') gtag('event', 'ad_impression', params);
  }

  // ---- Prebid (Journey by Mediavine) ----
  window.pbjs = window.pbjs || {};
  pbjs.que = pbjs.que || [];
  pbjs.que.push(function () {
    pbjs.onEvent('adRenderSucceeded', function (evt) {
      var bid = evt && evt.bid ? evt.bid : {};
      report({
        ad_slot: bid.adUnitCode || 'unknown',
        ad_source: bid.bidder || 'unknown',
      });
    });
  });

  // ---- GPT fallback ----
  window.googletag = window.googletag || { cmd: [] };
  googletag.cmd.push(function () {
    googletag.pubads().addEventListener('impressionViewable', function (event) {
      report({
        ad_slot: event.slot.getSlotElementId(),
        ad_source: 'gpt',
      });
    });
  });
})();
