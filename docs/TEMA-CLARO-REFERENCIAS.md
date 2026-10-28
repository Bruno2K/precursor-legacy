# Tema claro com superfícies diferenciadas

Referências oficiais consultadas em 26/10/2026:

- Carbon/IBM: https://www.carbondesignsystem.com/building-blocks/foundations/themes/code — distingue White, Gray 10 e temas escuros e permite seções em outro tema. Referência para não confundir tema claro com todas as superfícies brancas.
- Atlassian: https://atlassian.design/foundations/elevation/ — superfícies sunken/default/raised/overlay têm funções diferentes; separar camadas e limitar ruído visual.
- Material 3: https://m3.material.io/styles/color/roles — cores por papel, incluindo superfícies e containers. A página depende de JavaScript; a consulta também encontrou a documentação oficial Android em https://developer.android.com/develop/ui/compose/designsystems/material3.

Primeira proposta rejeitada pelo usuário: navbar azul acinzentado de luminosidade média, sidebar azul/cinza, canvas mais fechado, cards de conteúdo com fundos diferentes e indicadores em areia, azul-petróleo claro, verde-sálvia e azul-lavanda. Tabelas têm cabeçalho mais marcado e alternância de linhas; campos de entrada são áreas menores e mais claras. Não há mudança do tema escuro.

Esta é uma decisão de design do projeto inspirada nos sistemas consultados, não uma reprodução exata de suas paletas nem uma garantia clínica de conforto visual. O aceite do usuário depende da percepção na sua tela/iluminação.

Os valores aprovados ficam centralizados em public/ui/shared/palette.css; os aliases e regras de compatibilidade continuam em public/ui/shared/comfort.css, carregado nas duas áreas e login. As regras claras excluem tanto data-theme=dark como data-entry-theme=dark. A compatibilidade com CSS legado usa overrides limitados a superfícies; componentes e contratos não são alterados.


Revisão após avaliação: removidos os fundos azulados, os quatro indicadores coloridos e a navbar azul. A composição usa neutros de baixa saturação, canvas em pedra, navegação cinza e superfícies claras com leve tom quente. Azul fica restrito a ações e seleção; os indicadores compartilham a mesma superfície.
