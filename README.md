# Meu Closet 👗

Guarda-roupa inteligente com stylist de IA. É um app web (PWA) instalado no iPhone pelo Safari.

## Instalar no iPhone
1. Abra o link do app no **Safari**.
2. Toque em **Compartilhar** → **Adicionar à Tela de Início**.

## Ativar a IA (opcional)
Nos **Ajustes** do app, cole uma chave da Anthropic (console.anthropic.com → API Keys).
A chave e as fotos ficam guardadas só no celular.

## Para desenvolvedores
```bash
npm install
npm run dev      # rodar localmente
npm run build    # gerar a pasta dist/
```
A publicação no GitHub Pages é automática (`.github/workflows/deploy.yml`) a cada push na `main`.
