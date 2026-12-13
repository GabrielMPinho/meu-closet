# Meu Closet

Guarda-roupa inteligente com stylist de IA. É um app web (PWA) que se instala no iPhone pelo Safari, sem App Store.

## O que o app faz
- **Cadastro por foto:** cada peça tem foto de frente e de costas.
- **IA categoriza:** tipo, cor, estampa, estilo, estação e detalhes (inclusive das costas).
- **Looks por ocasião:** Sair com amigos, Trabalho ou Eventos chiques, com explicação e dica.
- **Ver o look de frente e de costas:** as peças giram para mostrar o outro lado.
- **Controle:** salvar favoritos, "Gerar outro", travar uma peça e montar o look em volta dela, marcar "Vou usar".
- **Funciona sem IA:** a stylist local monta looks por regras de cor, ocasião e estação.
- **Privacidade:** fotos, looks e chave da IA ficam só no celular (IndexedDB e localStorage). Não há servidor nem banco de dados.

## Instalar no iPhone
1. Abra o link do app no **Safari**.
2. Toque em **Compartilhar** → **Adicionar à Tela de Início**.
3. Abra pelo ícone **Closet** na tela inicial.

## Ativar a IA (opcional)
1. No app, vá em **Ajustes**.
2. Cole a chave no campo **"Chave da IA (ChatGPT ou Claude)"**:
   - ChatGPT: platform.openai.com → API keys (começa com `sk-`).
   - Claude: console.anthropic.com → API Keys (começa com `sk-ant-`).
3. Toque em **Salvar e testar**. Deve aparecer **"Ativada · ChatGPT"** ou **"Ativada · Claude"**.

> Nunca coloque a chave no código, em commits ou em mensagens. Ela fica guardada só no aparelho.

## Backup
Em **Ajustes**, use **Exportar backup** para salvar um arquivo com todas as peças e looks. Use **Importar backup** para restaurar no mesmo ou em outro aparelho.

## Para desenvolvedores

### Stack
- [Vite](https://vitejs.dev) + [Preact](https://preactjs.com) (JSX), CSS puro.
- IndexedDB para peças e looks (fotos como Blob), localStorage para ajustes.
- Service worker (`public/sw.js`) e manifest (`public/manifest.webmanifest`) para funcionar como app.
- IA chamada direto do navegador: SDK `openai` (ChatGPT) e `@anthropic-ai/sdk` (Claude), carregados sob demanda.

### Rodar localmente
```bash
npm install
```
```bash
npm run dev
```
```bash
npm run build
```
O build vai para a pasta `dist/`.

### Estrutura
```
src/
  app.jsx        telas e componentes
  ai.js          chamadas à IA (ChatGPT/Claude), prompts e schemas
  stylist.js     stylist local (regras) e validação dos looks da IA
  db.js          IndexedDB + ajustes
  image.js       compressão de fotos e detecção de cor
  constants.js   categorias, estilos, estações e ocasiões
  icons.jsx      ícones SVG
  styles.css     estilos
public/          manifest, service worker e ícones
```

### Deploy (Vercel)
O projeto está ligado à Vercel: **todo push na `main` publica automaticamente**.

Configuração na Vercel (detectada sozinha):
- Framework: **Vite**
- Build command: `npm run build`
- Output directory: `dist`

Depois de publicar, o app atualiza sozinho no iPhone na próxima vez que for aberto com internet.
