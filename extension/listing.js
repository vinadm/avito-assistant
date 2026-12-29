// Executed inside the product tab. Never use the page body or recommendations.
function readListing(expectedId) {
  const idOf = url => new URL(url, location.href).pathname.match(/(?:_|\/items\/)(\d{6,})\/?$/)?.[1];
  if (!/^https:\/\/(www\.)?avito\.ru$/.test(location.origin) || idOf(location.href) !== expectedId) return null;
  const canonical = document.querySelector('link[rel="canonical"]')?.href;
  if (canonical && idOf(canonical) !== expectedId) return null;
  function field(selectors, max) {
    for (const selector of selectors) {
      const el = document.querySelector(selector);
      if (!el || el.closest('aside, [data-marker*="recommend"], [data-marker="item"]')) continue;
      const value = (el.innerText || el.content || el.textContent || '').trim();
      if (value) return value.replace(/[ \t]+/g, ' ')
        .replace(/[\w.+-]+@[\w.-]+\.[a-z]{2,}/gi, '[почта]')
        .replace(/(?:\+7|8)[\s()-]*\d{3}[\s()-]*\d{3}[\s-]*\d{2}[\s-]*\d{2}\b/g, '[телефон]')
        .slice(0, max);
    }
    return '';
  }
  const title = field(['[data-marker="item-view/title-info"] h1', 'h1[itemprop="name"]', 'main h1', 'h1'], 240);
  const description = field(['[data-marker="item-view/item-description"]', '[data-marker="item-view/description"]',
    'main [itemprop="description"]', '[class*="style-item-description"]', '[itemprop="description"]'], 5000);
  const parameters = field(['[data-marker="item-view/item-params"]', '[data-marker="item-view/params"]', '[class*="params-paramsList"]'], 2500);
  const price = field(['[data-marker="item-view/item-price"]', '[data-marker="item-view/price"]', '[itemprop="price"]'], 80);
  if (!title || !(description || parameters) || /объявление (удалено|недоступно)|доступ ограничен/i.test(title)) return null;
  return { title, price, parameters, description };
}

function formatListing(card) {
  return [card.title, card.price && 'Цена: ' + card.price, card.parameters && 'Характеристики: ' + card.parameters,
    card.description && 'Описание: ' + card.description].filter(Boolean).join('\n');
}

async function loadListing(link) {
  if (!link || !/^https:\/\/(www\.)?avito\.ru\//.test(link)) return null;
  const id = new URL(link).pathname.match(/(?:_|\/items\/)(\d{6,})\/?$/)?.[1];
  if (!id) return null;
  let tab;
  let partial = null;
  try {
    tab = await chrome.tabs.create({ url: link, active: false });
    for (let i = 0; i < 16; i++) {
      await sleep(500);
      const state = await chrome.tabs.get(tab.id);
      if (state.status !== 'complete') continue;
      const card = await inject(tab.id, readListing, id);
      if (card?.description) return card;
      partial = card;
    }
    return partial;
  } catch {
    return null;
  } finally {
    if (tab) {
      const state = await chrome.tabs.get(tab.id).catch(() => null);
      if (state && !state.active && !state.pinned && !state.pendingUrl &&
          state.url?.split(/[?#]/)[0] === link) await chrome.tabs.remove(tab.id).catch(() => {});
    }
  }
  return null;
}
