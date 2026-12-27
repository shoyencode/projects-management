import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';

import {
  cleanUrl,
  collect,
  parseAnthropic,
  parseFeed,
  parseGitHubTrending,
  parseHackerNews,
  plainText,
  render,
} from './collecter.mjs';

const NOW = Date.parse('2026-12-27T12:00:00Z');

const rss = (...items) => `<rss><channel><title>Feed</title>${items.join('')}</channel></rss>`;
const rssItem = ({ title = 'Title', link = 'https://example.com/a', date = 'Sat, 26 Dec 2026 10:00:00 GMT', description = '' } = {}) =>
  `<item><title>${title}</title><link>${link}</link><pubDate>${date}</pubDate><description>${description}</description></item>`;
const source = (overrides = {}) => ({ nom: 'Source', type: 'flux', url: 'https://example.com/feed', max: 10, ...overrides });

test('reads an RSS item, with escaped or CDATA content', () => {
  const [escaped, cdata] = parseFeed(
    rss(
      rssItem({ title: 'Cats &amp; dogs', description: '&lt;p&gt;Up to &lt;strong&gt;5 GB&lt;/strong&gt; &amp;amp; more&lt;/p&gt;' }),
      rssItem({ title: '<![CDATA[2.1.358]]>', description: '<![CDATA[<ul><li>One</li><li>Two</li></ul>]]>' }),
    ),
  );
  assert.equal(escaped.title, 'Cats & dogs');
  assert.equal(plainText(escaped.excerpt, 100), 'Up to 5 GB & more');
  assert.equal(escaped.date.toISOString(), '2026-12-26T10:00:00.000Z');
  assert.equal(cdata.title, '2.1.358');
  assert.equal(plainText(cdata.excerpt, 100), '• One • Two');
});

test('reads an Atom entry and prefers its alternate link', () => {
  const [entry] = parseFeed(`<feed><entry>
    <title>Note</title>
    <link rel="self" href="https://example.com/self"/>
    <link href="https://example.com/note" rel="alternate"/>
    <published>2026-12-27T12:25:25+00:00</published>
    <summary type="html">&lt;p&gt;Hello&lt;/p&gt;</summary>
  </entry></feed>`);
  assert.equal(entry.url, 'https://example.com/note');
  assert.equal(entry.title, 'Note');
  assert.equal(plainText(entry.excerpt, 100), 'Hello');
});

test('reads Hacker News stories, including those without an external link', () => {
  const [story, ask] = parseHackerNews(
    JSON.stringify({
      hits: [
        { title: 'Story', url: 'https://example.com/s', created_at: '2026-12-26T10:00:00Z', points: 500, num_comments: 12, objectID: '1' },
        { title: 'Ask HN', url: null, created_at: '2026-12-26T10:00:00Z', points: 400, objectID: '42' },
      ],
    }),
  );
  assert.equal(story.excerpt, '500 points, 12 commentaires');
  assert.equal(ask.url, 'https://news.ycombinator.com/item?id=42');
});

test('reads Anthropic articles whatever the order of their keys', () => {
  const page = (value) => `<script>self.__next_f.push([1,${JSON.stringify(value)}])</script>`;
  const posts = [
    { _id: '1', _type: 'article', articleType: 'news', linkedUrl: '/claude-x', publishedOn: '2026-12-21', summary: 'A {new} "model".', title: 'Claude X', slug: { current: 'x' } },
    { _id: '2', _type: 'article', title: 'Rust', slug: { current: 'rust' }, articleType: 'research', publishedOn: '2026-12-20', category: 'Engineering' },
    { _id: '3', _type: 'article', title: 'Draft without a slug', articleType: 'news' },
  ];
  const text = JSON.stringify({ posts });
  // The page splits its data anywhere, even in the middle of an object.
  const articles = parseAnthropic(page(text.slice(0, 90)) + page(text.slice(90)));
  assert.deepEqual(
    articles.map(({ title, url, excerpt }) => ({ title, url, excerpt })),
    [
      { title: 'Claude X', url: 'https://www.anthropic.com/claude-x', excerpt: 'A {new} "model".' },
      { title: 'Rust', url: 'https://www.anthropic.com/engineering/rust', excerpt: '' },
    ],
  );
});

test('reads GitHub trending repositories', () => {
  const [repo] = parseGitHubTrending(`<article class="Box-row">
    <h2 class="h3 lh-condensed"><a data-x="1" href="/acme/tool">acme / tool</a></h2>
    <p class="col-9 color-fg-muted my-1">A handy tool</p>
    <span itemprop="programmingLanguage">Rust</span>
    <span>1,234 stars this week</span></article>`);
  assert.equal(repo.url, 'https://github.com/acme/tool');
  assert.equal(repo.excerpt, 'Rust, +1 234 étoiles cette semaine. A handy tool');
});

test('neutralizes markup and hidden characters', () => {
  assert.equal(plainText('<script>alert(1)</script>Hi <b>there</b>', 100), 'Hi there');
  assert.equal(plainText('a\u200bb\u202ec\u{e0041}d', 100), 'a b c d');
  assert.equal(plainText('[click](javascript:x) `code`', 100), "(click)(javascript:x) 'code'");
  assert.equal(plainText('&lt;img src=x&gt;', 100), 'img src=x');
});

test('shortens long text on a word boundary', () => {
  const short = plainText('word '.repeat(100), 40);
  assert.ok([...short].length <= 40);
  assert.match(short, /word…$/);
});

test('keeps web links only and drops tracking parameters', () => {
  assert.equal(cleanUrl('https://example.com/a?utm_source=x&amp;id=1#part'), 'https://example.com/a?id=1#part');
  assert.equal(cleanUrl('https://example.com/a_(b)'), 'https://example.com/a_%28b%29');
  assert.equal(cleanUrl('javascript:alert(1)'), null);
  assert.equal(cleanUrl('not a link'), null);
});

test('keeps recent items only, newest first, without duplicates across sources', async () => {
  const pages = {
    'https://example.com/feed': rss(
      rssItem({ title: 'Older', link: 'https://example.com/older', date: 'Mon, 21 Dec 2026 10:00:00 GMT' }),
      rssItem({ title: 'Newest', link: 'https://example.com/newest?utm_medium=rss' }),
      rssItem({ title: 'Too old', link: 'https://example.com/old', date: 'Tue, 01 Dec 2026 10:00:00 GMT' }),
    ),
    'https://example.com/other': rss(rssItem({ title: 'Same link', link: 'https://example.com/newest' })),
  };
  const report = await collect(
    { jours: 8, sources: [source(), source({ nom: 'Other', url: 'https://example.com/other' })] },
    { now: NOW, getText: async (url) => pages[url] },
  );
  assert.deepEqual(report.results[0].items.map((item) => item.title), ['Newest', 'Older']);
  assert.deepEqual(report.results[1].items, []);
});

test('removes the repeated title and the WordPress closing line', async () => {
  const description = 'New thing: it is faster. The post New thing appeared first on The Blog.';
  const report = await collect(
    { jours: 8, sources: [source()] },
    { now: NOW, getText: async () => rss(rssItem({ title: 'New thing', description })) },
  );
  assert.equal(report.results[0].items[0].excerpt, 'it is faster.');
});

test('reads several pages of a feed', async () => {
  const asked = [];
  await collect(
    { jours: 8, sources: [source({ pages: 3 })] },
    { now: NOW, getText: async (url) => asked.push(url) && rss(rssItem()) },
  );
  assert.deepEqual(asked, ['https://example.com/feed', 'https://example.com/feed?paged=2', 'https://example.com/feed?paged=3']);
});

test('reports a broken source without losing the others', async () => {
  const report = await collect(
    {
      jours: 8,
      sources: [source({ nom: 'Down' }), source({ nom: 'Changed', url: 'https://example.com/changed' }), source({ nom: 'Fine', url: 'https://example.com/fine' }), source({ nom: 'Typo', type: 'fluxx' })],
    },
    {
      now: NOW,
      getText: async (url) => {
        if (url.endsWith('/feed')) throw new Error('réponse HTTP 503');
        return url.endsWith('/changed') ? '<html>new layout</html>' : rss(rssItem({ title: 'Still here' }));
      },
    },
  );
  const digest = render(report);
  assert.match(digest, /Sources lues : 1 sur 4\./);
  assert.match(digest, /- Down : réponse HTTP 503/);
  assert.match(digest, /- Changed : aucun article reconnu/);
  assert.match(digest, /- Typo : type de source inconnu : fluxx/);
  assert.match(digest, /- 26 déc\. · \[Still here\]\(https:\/\/example\.com\/a\)/);
});

test('says how many items were left out', async () => {
  const items = [1, 2, 3].map((n) => rssItem({ title: `Item ${n}`, link: `https://example.com/${n}` }));
  const report = await collect({ jours: 8, sources: [source({ max: 2 })] }, { now: NOW, getText: async () => rss(...items) });
  assert.match(render(report), /## Source \(2 sur 3\)/);
});

test('every configured source has a known type, a secure address and a limit', async () => {
  const { veille } = JSON.parse(await readFile(new URL('../reglages.json', import.meta.url), 'utf8'));
  assert.ok(veille.jours >= 7);
  for (const entry of veille.sources) {
    assert.ok(['flux', 'anthropic', 'hackernews', 'github-trending'].includes(entry.type), entry.nom);
    assert.ok(entry.url.startsWith('https://'), entry.nom);
    assert.ok(entry.max > 0, entry.nom);
  }
  assert.equal(new Set(veille.sources.map((entry) => entry.nom)).size, veille.sources.length);
});
