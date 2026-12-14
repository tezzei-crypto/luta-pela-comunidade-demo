// Server-rendered metadata is available to link crawlers without JavaScript or a login.
const origin = 'https://www.lutapelacomunidade.com.br';
const siteName = 'Luta pela Comunidade';
const description = 'Jiu-jítsu gratuito para crianças e adolescentes em Petrópolis. Esporte, educação e oportunidade.';
const defaultImage = `${origin}/social-preview-v1.png`;
const escape = value => String(value).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const decode = value => value.replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>');

export function withSocialPreview(html, pathname) {
  const privatePage = /^\/(administracao|portal|professor|psicologia|assistencia-social)(\/|$)/.test(pathname);
  const canonicalPath = pathname.replace(/index\.html$/, '');
  const canonical = origin + (canonicalPath.startsWith('/') && !canonicalPath.startsWith('//') ? canonicalPath : '/');
  const title = privatePage ? `${siteName} — Área da equipe` : decode(html.match(/<title>([^<]*)<\/title>/i)?.[1] || siteName);
  const pageDescription = privatePage ? 'Acesso da equipe ao projeto Luta pela Comunidade.' : decode(html.match(/<meta\s+name="description"\s+content="([^"]*)"/i)?.[1] || description);
  const article = new Map([
    ['/noticias/amavale-estadual-jiu-jitsu/', {src:'/noticias/amavale-estadual.jpg',width:900,height:1125,alt:'Amavale, 7º lugar geral no Estadual de Jiu-Jítsu.'}],
    ['/noticias/vagas-vale-do-carangola/', {src:'/noticias/vagas-vale-do-carangola.jpg',width:900,height:1125,alt:'Duas crianças ilustradas de quimono branco acenam na entrada do tatame. Há vagas no Vale do Carangola.'}],
    ['/noticias/jiu-jitsu-valparaiso/', {src:'/noticias/jiu-jitsu-valparaiso.jpg',width:900,height:1125,alt:'Ilustração de duas crianças de quimono se cumprimentando. Valparaíso, jiu-jítsu gratuito.'}],
    ['/noticias/ferias-e-volta-ao-tatame/', {src:'/noticias/ferias-e-volta-ao-tatame.jpg',width:1200,height:800,alt:'Papai Noel de quimono e faixa preta deseja boas festas no tatame.'}],
    ['/noticias/balanco-tatame-2026/', {src:'/noticias/balanco-tatame-2026.jpg',width:900,height:1125,alt:'Ilustração de jovens no tatame com o balanço de 85 crianças e adolescentes e 472 presenças.'}],
  ]).get(canonicalPath);
  const image = article ? origin + article.src : defaultImage;
  const tags = [
    `<link rel="canonical" href="${escape(canonical)}">`,
    ...Object.entries({
      'og:type': article ? 'article' : 'website', 'og:site_name': siteName, 'og:locale': 'pt_BR',
      'og:title': title, 'og:description': pageDescription, 'og:url': canonical,
      'og:image': image, 'og:image:secure_url': image, 'og:image:type': article ? 'image/jpeg' : 'image/png',
      'og:image:width': article?.width ?? 1734, 'og:image:height': article?.height ?? 907,
      'og:image:alt': article?.alt ?? 'Luta pela Comunidade — Jiu-jitsu. Esporte, educação e oportunidade. Petrópolis, RJ.'
    }).map(([property, content]) => `<meta property="${property}" content="${escape(content)}">`),
    '<meta name="twitter:card" content="summary_large_image">',
    `<meta name="twitter:title" content="${escape(title)}">`,
    `<meta name="twitter:description" content="${escape(pageDescription)}">`,
    `<meta name="twitter:image" content="${image}">`
  ].join('\n');
  return html.replace(/<\/head>/i, `${tags}\n</head>`);
}
