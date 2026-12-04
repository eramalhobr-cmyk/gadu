/** ANEXOS_ENABLED=0 desliga o anexo de arquivos na conversa e o "Importar extrato" do Financeiro. Ligado por padrão (a leitura é local, sem IA). */
export const anexosEnabled = () => process.env.ANEXOS_ENABLED !== "0";
/**
 * ANEXO_IA_ENABLED=1 liga a leitura com IA de fotos e PDFs escaneados (usa o orçamento de IA, tipo `vision`).
 * DESLIGADA por padrão: custo novo, espera o ok do Eduardo.
 */
export const anexoIaEnabled = () => anexosEnabled() && process.env.ANEXO_IA_ENABLED === "1";
