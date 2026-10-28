# CSS: propriedade, geração e validação

A revisão preserva a aparência aprovada. Não troca a paleta nem a distribuição das telas. Os workspaces têm fontes por componente em styles/operator e styles/supervisor; styles/bundles.json define a ordem explícita. Os dois workspace.css públicos são artefatos gerados, mantidos no pacote para que o runtime não precise de dependências de build.

## Onde alterar

- Paleta clara/grafite: public/ui/shared/palette.css. Os componentes usam aliases semânticos; não introduzir uma segunda cópia das cores.
- Estrutura do atendimento: styles/operator/{shell,inbox,conversation,support,history,responsive,composer,toolbar}.css.
- Estrutura da supervisão: styles/supervisor/{history,queries,administration,shell,dashboard,tables,reports,dialogs,responsive,access-and-import,operations,forms}.css.
- Conta, sidebar, controles, tabelas, loading e temas: public/ui/shared.
- Áudio, anexos, preferências e calendário: public/ui/operator, em arquivos próprios.
- Densidade e adaptação legada da supervisão: public/ui/supervisor/compact.css e arquivos de formulário/relatório. Essas regras permanecem deliberadamente na cascata; não foram apagadas por parecerem antigas.

## Fluxo

1. Editar o componente responsável, mantendo o escopo da área/componente.
2. Executar npm run format: formata as fontes e gera os bundles.
3. Executar npm run check. styles:check exige sincronização exata, sintaxe válida e ausência das redundâncias comprováveis pelo gate.
4. Conferir temas, tabela vazia/preenchida, modais, foco e janela estreita quando a alteração afetar o layout.

O otimizador limita-se a declarações de longhand comprovadamente substituídas por declarações válidas de igual seletor/escopo/prioridade. Não expande shorthands, não atravessa condições/layers e não remove fallbacks desconhecidos. Foram retiradas nove declarações substituídas de dialogs.css. Não é um detector completo de CSS sem uso.

A ordem de importação permanece compatível com os widgets existentes. A equivalência de 28 folhas próprias foi conferida por AST após resolver os aliases da mesma paleta e normalizar as declarações redundantes. Esse controle evita tratar uma simples reorganização de arquivos como redesign. A inspeção no navegador complementa a comparação estrutural.

Novas correções devem ir para o componente responsável; não criar outro arquivo genérico final de correções. Remover dependências visuais dos fornecedores exige uma alteração própria com regressão, não uma exclusão automática de seus estilos.
