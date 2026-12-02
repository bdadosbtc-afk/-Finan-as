# Finanças

App pessoal de controle de gastos e fluxo de caixa. Roda no navegador e pode ser instalado no celular e no computador.

- Login com Google; dados no Firebase Firestore (só a conta dona tem acesso, pelas regras do Firestore).
- Funciona sem internet: os dados ficam guardados no aparelho e sincronizam depois.
- Importa faturas em PDF do Itaú e do Nubank (inclusive com senha). A leitura é feita no próprio aparelho.
- Modo de teste sem Firebase: abrir com `?local=1` (dados só no navegador).

## Estrutura

- `index.html`: layout e estilos.
- `js/app.js`: telas, formulário, importação.
- `js/calc.js`: cálculos (fluxo, previsões, rolagem, terceiros, alertas).
- `js/pdf.js`: leitura das faturas.
- `vendor/`: Firebase JS SDK 13.4.0 (Apache-2.0) e pdf.js 3.11.174 (Apache-2.0).
