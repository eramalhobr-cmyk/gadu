// Voz natural por frase (fluidez da conversa): a resposta é falada enquanto chega.
// Cada trecho (a 1ª frase completa, depois grupos de frases) vira uma síntese própria; até `adiantar` sínteses
// correm à frente enquanto a anterior toca, para não haver silêncio entre os trechos. A reprodução é sempre em ordem.
// Se uma síntese ou a reprodução falhar, aquele trecho e o resto seguem pela voz do aparelho (reserva), sem misturar
// as duas vozes de novo na mesma resposta. Sem DOM: a síntese, o tocador e a reserva são injetados (testável no Node).

export type Sintetizar = (texto: string, signal: AbortSignal) => Promise<Blob>;
export type Tocar = (audio: Blob, signal: AbortSignal) => Promise<void>;

export type OpcoesFila = {
  sintetizar: Sintetizar;
  tocar: Tocar;
  /** Fala o trecho pela voz do aparelho (quando a voz natural falha). */
  reserva: (texto: string) => void;
  /** O primeiro áudio começou a tocar (o app mostra "Falando"). */
  aoComecar: () => void;
  /** A fila esvaziou (o Speaker decide se a resposta inteira terminou). */
  aoAcabar: () => void;
  /** Quantas sínteses podem correr à frente da reprodução (padrão 2: a que toca e a próxima). */
  adiantar?: number;
};

type Item = { texto: string; audio: Promise<Blob> | null };

export class FilaFalaNatural {
  private itens: Item[] = [];
  private tocando = false;
  private ctrl = new AbortController();
  private degradada = false;
  private comecou = false;
  private o: OpcoesFila;
  constructor(o: OpcoesFila) { this.o = o; }

  /** Há trecho esperando síntese ou tocando. */
  get ativa(): boolean {
    return this.tocando || this.itens.length > 0;
  }
  /** A voz natural falhou nesta resposta: os próximos trechos vão direto para a voz do aparelho. */
  get usandoReserva(): boolean {
    return this.degradada;
  }

  /** Põe um trecho na fila. A síntese começa já (se houver vaga) e toca assim que os anteriores acabarem. */
  por(texto: string) {
    const t = texto.trim();
    if (!t) return;
    if (this.degradada) { this.o.reserva(t); return; }
    this.itens.push({ texto: t, audio: null });
    this.adiantarSinteses();
    void this.tocarProximo();
  }

  /** Para tudo: aborta sínteses em andamento, para o áudio e esquece a fila. */
  cancelar() {
    this.ctrl.abort();
    this.ctrl = new AbortController();
    this.itens = [];
    this.tocando = false;
    this.degradada = false;
    this.comecou = false;
  }

  private adiantarSinteses() {
    const n = Math.max(1, this.o.adiantar ?? 2);
    const signal = this.ctrl.signal;
    for (let i = 0; i < Math.min(n, this.itens.length); i++) {
      const item = this.itens[i];
      if (item.audio) continue;
      item.audio = this.o.sintetizar(item.texto, signal);
      item.audio.catch(() => {}); // a falha é tratada na vez do trecho
    }
  }

  private async tocarProximo() {
    if (this.tocando) return;
    const item = this.itens[0];
    if (!item) return;
    this.tocando = true;
    const ctrl = this.ctrl;
    try {
      if (!item.audio) this.adiantarSinteses();
      const audio = await item.audio!;
      if (ctrl.signal.aborted) return;
      if (!this.comecou) { this.comecou = true; this.o.aoComecar(); }
      await this.o.tocar(audio, ctrl.signal);
      if (ctrl.signal.aborted) return;
      this.itens.shift();
    } catch {
      if (ctrl.signal.aborted) return;
      // Falhou (síntese indisponível, teto, rede ou o navegador recusou o áudio): o resto vai pela voz do aparelho.
      this.degradada = true;
      const resto = this.itens.splice(0);
      for (const r of resto) this.o.reserva(r.texto);
    } finally {
      if (ctrl === this.ctrl) this.tocando = false;
    }
    if (ctrl !== this.ctrl) return;
    if (this.itens.length) {
      this.adiantarSinteses();
      void this.tocarProximo();
    } else {
      this.comecou = false;
      this.o.aoAcabar();
    }
  }
}
