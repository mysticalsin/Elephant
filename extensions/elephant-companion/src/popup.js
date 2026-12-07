const originInput = document.getElementById('origin');
const queryInput = document.getElementById('query');
const searchBtn = document.getElementById('search');
const resultsEl = document.getElementById('results');

chrome.storage.sync.get({ elephantOrigin: 'https://elephant.workers.dev' }, (res) => {
  if (originInput) originInput.value = res.elephantOrigin;
});

searchBtn?.addEventListener('click', () => {
  const origin = originInput?.value?.trim() || 'https://elephant.workers.dev';
  chrome.storage.sync.set({ elephantOrigin: origin }, () => {
    chrome.runtime.sendMessage({ type: 'SEARCH_PROOF', query: queryInput?.value || '' }, (res) => {
      if (!resultsEl) return;
      resultsEl.innerHTML = '';
      if (!res?.ok) {
        resultsEl.innerHTML = '<li>Sign in to your Elephant workspace first.</li>';
        return;
      }
      const items = [...(res.data?.rooms || []), ...(res.data?.videos || [])];
      if (items.length === 0) {
        resultsEl.innerHTML = '<li>No matching proof items found.</li>';
        return;
      }
      for (const item of items) {
        const li = document.createElement('li');
        li.textContent = item.accountName ? `${item.title} (${item.accountName})` : item.title;
        resultsEl.appendChild(li);
      }
    });
  });
});
