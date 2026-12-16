# Rótulos de demonstração em bases já populadas

O setup local usa as contas registradas em .local e insere apenas os registros que faltam. As seeds da agenda e da Demo 2A retornam existing depois de encontrar seus respectivos marcadores. Em uma base antiga, os rótulos gravados anteriormente permanecem. Isso inclui nomes de contas, pacientes, profissionais, conversas, serviços e textos históricos.

## Proposta de atualização seletiva

Prepare uma prévia somente leitura, com a lista exata de IDs prevista pela revisão antiga e pela escala gravada. Cruze o marcador da seed com a chave estável de cada linha e a origem técnica onde houver. Para a fila local, confirme telefone reservado, ID fixo da entrada, protocolo e origem juntos. Para o CRM da Demo 2A, confirme telefone reservado e source exato. Motivos locais com IDs numéricos e descrições antigas coincidentes são ambíguos sem evidência adicional da gravação e ficam fora da atualização.

Compare os rótulos antigos por bytes e confira os demais campos do registro contra uma referência da aplicação original. IDs reservados ou igualdade de rótulo demonstram uma correspondência, mas são insuficientes para atestar ausência de edições. Em bases sem histórico de edição completo ou outra evidência confiável desse estado, classifique a linha como candidata para revisão e deixe-a intacta. Exclua contas cujo histórico seja desconhecido, dados históricos de conversa e itens cujos rótulos tenham virado chaves ou referências textuais. Serviços e seus nomes copiados para a espera só entram com prova e verificação dos vínculos para o conjunto inteiro.

Quando a origem e a ausência de edição forem comprovadas em uma cópia descartável, faça a alteração em transação. Revalide a revisão ou o estado completo sob bloqueio da linha e use uma condição que exija o valor anterior exato. Alterações concorrentes, linhas desaparecidas, referências modificadas e proveniência ambígua ficam fora da escrita. Atualize apenas as colunas de apresentação aprovadas. A segunda execução deve reconhecer os valores já atualizados e produzir zero escritas. A prévia deve mostrar contagens por decisão, sem contatos, credenciais ou textos históricos.

Os runners atuais preservam a base antiga. Este procedimento fica como proposta para uma revisão separada, pois os dados históricos disponíveis na main atual não fornecem prova completa de ausência de edição em todas as tabelas.
