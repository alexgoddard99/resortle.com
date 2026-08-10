// Forward ad impressions to GA4. Mediavine serves ads via Google Publisher
// Tag (GPT); GPT flushes the googletag.cmd queue when it loads, so this
// registers safely before the ad script has arrived. Fires one GA4
// `ad_impression` event per viewable impression (MRC standard — at least 50%
// of the ad visible for 1s), which is what ad dashboards count.
window.googletag = window.googletag || { cmd: [] };
googletag.cmd.push(function () {
  googletag.pubads().addEventListener('impressionViewable', function (event) {
    if (typeof gtag !== 'function') return;
    gtag('event', 'ad_impression', {
      ad_slot: event.slot.getSlotElementId(),
      ad_unit_path: event.slot.getAdUnitPath(),
    });
  });
});
