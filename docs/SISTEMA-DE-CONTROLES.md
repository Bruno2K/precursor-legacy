# Controles do Retorna

O sistema de controles reaproveita a paleta e a família Inter do Retorna. O arquivo único é `public/ui/shared/controls.css`, importado uma vez pelas páginas de login, atendimento, gestão, profissional e Jornada. Ele também se aplica a formulários e modais gerados no navegador; não precisa de registro em JavaScript.

## Como escolher

| Uso | Tratamento |
| --- | --- |
| Confirmar, salvar, avançar | Botão primário, um por decisão quando possível; use `data-control-variant="primary"` no código novo. |
| Cancelar, voltar, abrir consulta | Neutro por padrão; `quiet` para ação de menor peso que já tem contexto suficiente. |
| Remover, cancelar de forma irreversível | `danger` e um verbo específico. Mantenha qualquer confirmação existente. |
| Continuar apesar de advertência | `warning`; a ação e o aviso têm texto próprio. |
| Campo editável, opções e texto longo | `input`, `select` e `textarea` nativos, com rótulo associado. Não use placeholder como rótulo. |
| Seleção de uma visão | Semântica do controle existente (`aria-pressed`, abas/seleção real). Aparência não muda essa semântica. |
| Erro de campo | `aria-invalid="true"`, mensagem acionável vinculada por `aria-describedby` e foco no primeiro erro ao validar. |
| Indisponível ou em processamento | Use `disabled` quando não puder operar. Para widgets que precisam continuar focáveis, `aria-disabled` descreve o estado; seu evento deve impedi-lo de agir. |
| Valor somente para consulta | `readonly` quando nativo; mantenha o conteúdo legível e selecionável. |

Identifique botões de ícone com nome acessível. Prefira `select` a reconstruir o seletor quando a escolha é entre opções fixas. Para listas com busca e edição livre, escolha semântica apropriada antes de estilizar.

Controles de formulário têm mínimo de 42 px, ou 44 px em ponteiro móvel. Ações compactas usam mínimo de 34 px ou 40 px em toque quando estiverem em uma tabela ou em região marcada com `data-control-density="compact"`. A tipografia, o contorno de foco de 2 px, a borda, o preenchimento e os estados claro/escuro são definidos pelos tokens `--control-*`. Layouts continuam responsáveis por largura, alinhamento e agrupamento das ações. Não se introduzem estados de erro, alteração de validação ou permissões só via CSS.

A camada nomeada central define a aparência dos elementos adotados com prioridade sobre regras de tema legadas que já usam `!important`. Não deve definir posição, ocultar controles nem mudar direitos. Não acrescente novas regras concorrentes à camada antiga. Use o isolamento `data-control-local` apenas se um controle especializado precisar de geometria própria.

## Superfícies cobertas

- **Acesso:** usuário, senha, lembrar usuário, erro, mostrar senha e envio. O botão de mostrar senha e o seletor de tema conservam o dimensionamento da composição de login.
- **Atendimento:** formulários de Meu trabalho, Solicitações, Agendamento, Dia da clínica, Atendimentos anteriores, indicadores, busca, modais de mídia e edição. O campo de texto do compositor de chat, teclas de anexo/áudio e cartões da carteira mantêm sua apresentação, com foco compartilhado.
- **Gestão:** relatórios, dashboard, trabalho em curso, equipes e acessos, cadastro, regras, clientes, importação, modelos e canal. Modais e controles criados via JS herdam o sistema sem alteração de rotas.
- **Profissional:** Meu dia, Atendimentos, Compromisso e Perfil (inclui o acesso pelo gestor). Controles dinâmicos adotam o sistema.
- **Jornada:** campos da edição, simulação, filtros, rascunho e publicação. Os cartões do grafo, zoom e fechamento do inspetor mantêm suas dimensões e sinalização locais.
- **Componentes preservados:** alvos compactos e interações próprias no cabeçalho/sidebar, paginação de terceiros, botões de expansão de registro, botões especiais de mídia, controles de ícone, câmera e gravação. Botões em tabelas que sejam ações do próprio produto recebem a densidade compacta; widgets externos preservam seus estilos.

Referências para evolução: [Carbon — padrões de formulário](https://www.carbondesignsystem.com/building-blocks/core/patterns/forms), [WCAG 2.2](https://www.w3.org/TR/wcag/) e [WAI-ARIA APG — combobox](https://www.w3.org/WAI/ARIA/apg/patterns/combobox/). Não há dependência desses sites em tempo de execução.
