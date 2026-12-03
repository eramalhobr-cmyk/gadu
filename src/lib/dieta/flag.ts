/** DIETA_ENABLED=0 desliga a Dieta (tela, rotas, ações, bloco do chat, cartão do Hoje e lembrete de dose). Ligada por padrão. */
export const dietaEnabled = () => process.env.DIETA_ENABLED !== "0";
/** DIETA_FOTO_IA_ENABLED=0 desliga só a estimativa pela foto do prato (usa o orçamento de IA). Ligada por padrão. */
export const dietaFotoIaEnabled = () => dietaEnabled() && process.env.DIETA_FOTO_IA_ENABLED !== "0";
