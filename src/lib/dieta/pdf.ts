// PDF mínimo escrito à mão (sem dependência): A4, Helvetica com WinAnsi (acentos do português), quebra de linha e de página.
// Só texto: título, subtítulo, parágrafo e linha discreta. Usado no relatório da Dieta para o médico.

export type LinhaPdf = { tipo: "h1" | "h2" | "p" | "mut"; texto: string };

const W = 595, H = 842, MARGEM = 50;
const ESTILO = { h1: { tam: 18, fonte: "F2", antes: 0, cor: "0 0 0" }, h2: { tam: 13, fonte: "F2", antes: 10, cor: "0 0 0" }, p: { tam: 10, fonte: "F1", antes: 0, cor: "0 0 0" }, mut: { tam: 9, fonte: "F1", antes: 0, cor: "0.4 0.4 0.4" } } as const;

// Caracteres fora do Latin-1 que o WinAnsi tem em outra posição; o resto fora da tabela vira "?".
const WINANSI: Record<string, number> = { "€": 0x80, "…": 0x85, "–": 0x96, "—": 0x97, "‘": 0x91, "’": 0x92, "“": 0x93, "”": 0x94, "•": 0x95 };

/** Texto → bytes WinAnsi, já com ( ) \ escapados para string literal do PDF. */
export function winAnsi(texto: string): number[] {
  const out: number[] = [];
  for (const ch of texto.normalize("NFC")) {
    let c = WINANSI[ch] ?? ch.codePointAt(0)!;
    if (c > 0xff || (c < 0x20 && c !== 0x09)) c = 0x3f;
    if (c === 0x28 || c === 0x29 || c === 0x5c) out.push(0x5c);
    out.push(c);
  }
  return out;
}

/** Quebra pelo número de caracteres que cabem (largura média da Helvetica, um pouco folgada). */
export function quebrar(texto: string, tam: number, largura = W - 2 * MARGEM): string[] {
  const max = Math.max(10, Math.floor(largura / (tam * 0.52)));
  const out: string[] = [];
  for (const par of texto.split("\n")) {
    let linha = "";
    for (const palavra of par.split(/\s+/).filter(Boolean)) {
      const tentativa = linha ? `${linha} ${palavra}` : palavra;
      if (tentativa.length <= max) { linha = tentativa; continue; }
      if (linha) out.push(linha);
      linha = palavra.length > max ? palavra.slice(0, max) : palavra;
    }
    out.push(linha);
  }
  return out;
}

/** Monta o arquivo PDF. Rodapé com número da página e o texto de `rodape`. */
export function gerarPdf(linhas: LinhaPdf[], rodape = ""): Uint8Array {
  const paginas: number[][] = [];
  let atual: number[] = [];
  let y = H - MARGEM;
  const txt = (s: string) => atual.push(...Array.from(s, (c) => c.charCodeAt(0)));
  const novaPagina = () => { if (atual.length) paginas.push(atual); atual = []; y = H - MARGEM; };
  for (const l of linhas) {
    const e = ESTILO[l.tipo];
    const alt = e.tam * 1.4;
    for (const [i, parte] of quebrar(l.texto, e.tam).entries()) {
      const extra = i === 0 ? e.antes : 0;
      if (y - extra - alt < MARGEM + 20) novaPagina();
      y -= extra + alt;
      txt(`BT /${e.fonte} ${e.tam} Tf ${e.cor} rg ${MARGEM} ${y.toFixed(1)} Td (`);
      atual.push(...winAnsi(parte));
      txt(") Tj ET\n");
    }
  }
  novaPagina();
  if (!paginas.length) paginas.push([]);
  const total = paginas.length;
  paginas.forEach((p, i) => {
    const r = `BT /F1 8 Tf 0.4 0.4 0.4 rg ${MARGEM} 30 Td (`;
    p.push(...Array.from(r, (c) => c.charCodeAt(0)), ...winAnsi(`${rodape}${rodape ? " · " : ""}Página ${i + 1} de ${total}`), ...Array.from(") Tj ET\n", (c) => c.charCodeAt(0)));
  });

  // Objetos: 1 catálogo, 2 páginas, 3 e 4 fontes, depois (página, conteúdo) para cada página.
  const objs: number[][] = [];
  const s = (x: string) => Array.from(x, (c) => c.charCodeAt(0));
  const kids = paginas.map((_, i) => `${5 + i * 2} 0 R`).join(" ");
  objs.push(s("<< /Type /Catalog /Pages 2 0 R >>"));
  objs.push(s(`<< /Type /Pages /Kids [${kids}] /Count ${total} >>`));
  objs.push(s("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>"));
  objs.push(s("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>"));
  paginas.forEach((conteudo, i) => {
    objs.push(s(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${W} ${H}] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${6 + i * 2} 0 R >>`));
    objs.push([...s(`<< /Length ${conteudo.length} >>\nstream\n`), ...conteudo, ...s("\nendstream")]);
  });
  const bytes: number[] = s("%PDF-1.4\n%\xe2\xe3\xcf\xd3\n");
  const offsets: number[] = [];
  objs.forEach((o, i) => { offsets.push(bytes.length); bytes.push(...s(`${i + 1} 0 obj\n`), ...o, ...s("\nendobj\n")); });
  const xref = bytes.length;
  bytes.push(...s(`xref\n0 ${objs.length + 1}\n0000000000 65535 f \n`));
  for (const off of offsets) bytes.push(...s(`${String(off).padStart(10, "0")} 00000 n \n`));
  bytes.push(...s(`trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`));
  return Uint8Array.from(bytes);
}
