// Dependency-free, because the interface loads this too.
export const ENGINES = [
  { id: 'duckduckgo', name: 'DuckDuckGo', bang: 'd', url: 'https://duckduckgo.com/?q=%s', hints: 'https://duckduckgo.com/ac/?q=%s&type=list' },
  { id: 'brave', name: 'Brave Search', bang: 'b', url: 'https://search.brave.com/search?q=%s', hints: 'https://search.brave.com/api/suggest?q=%s' },
  { id: 'startpage', name: 'Startpage', bang: 's', url: 'https://www.startpage.com/sp/search?query=%s', hints: 'https://www.startpage.com/osuggestions?q=%s' },
  { id: 'kagi', name: 'Kagi', bang: 'k', url: 'https://kagi.com/search?q=%s', hints: 'https://kagisuggest.com/api/autosuggest?q=%s' },
  { id: 'mojeek', name: 'Mojeek', bang: 'm', url: 'https://www.mojeek.com/search?q=%s' },
  { id: 'ecosia', name: 'Ecosia', bang: 'e', url: 'https://www.ecosia.org/search?q=%s', hints: 'https://ac.ecosia.org/autocomplete?q=%s&type=list' },
  { id: 'google', name: 'Google', bang: 'g', url: 'https://www.google.com/search?q=%s', hints: 'https://suggestqueries.google.com/complete/search?client=firefox&q=%s' },
  { id: 'wikipedia', name: 'Wikipedia', bang: 'w', url: 'https://en.wikipedia.org/w/index.php?search=%s', hints: 'https://en.wikipedia.org/w/api.php?action=opensearch&search=%s' },
  { id: 'github', name: 'GitHub', bang: 'gh', url: 'https://github.com/search?q=%s' },
  { id: 'mdn', name: 'MDN', bang: 'mdn', url: 'https://developer.mozilla.org/en-US/search?q=%s' },
  { id: 'youtube', name: 'YouTube', bang: 'yt', url: 'https://www.youtube.com/results?search_query=%s' },
];
