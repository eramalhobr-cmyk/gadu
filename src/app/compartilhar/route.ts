import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";

// "Compartilhar → GaDu" no celular. Quem lê o conteúdo é o service worker (public/sw.js), no próprio aparelho: guarda por
// instantes e abre o leitor do Financeiro. Esta rota só responde quando o service worker ainda não está ativo (primeira
// abertura): não lê nem guarda nada e abre o leitor vazio, para a pessoa colar o código. Nada vai para a URL nem para o log.
function abrirLeitor(request: Request) {
  return NextResponse.redirect(new URL("/app?tab=financeiro&acao=ler", request.url), 303);
}

export const POST = abrirLeitor;
export const GET = abrirLeitor;
