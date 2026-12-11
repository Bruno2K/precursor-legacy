# PREC-201 · Agenda nativa por profissional

No menu **Agenda**, a equipe consulta o expediente, os bloqueios e as ofertas por profissional, data e serviço. Gestão e supervisão configuram o fuso, profissionais, serviços com duração em minutos, expediente semanal e bloqueios. O operador pode consultar as ofertas com sua sessão autenticada. As projeções da agenda contêm apenas agenda e catálogo administrativo.

O fuso da clínica é um identificador IANA. Pode ser ajustado antes do primeiro cadastro de profissional. A partir daí fica fixo para preservar o significado do expediente semanal e dos bloqueios. Trocar o fuso numa instalação já configurada requer uma decisão de corte. O fuso do host, do banco e do navegador não define o calendário da clínica.

## Configuração e ofertas

- Marque o dia da semana e informe as faixas no horário civil da clínica. Use `24:00` como fim de dia. Divida expedientes que atravessam a meia-noite em uma faixa por dia. Faixas contíguas são reunidas. Faixas sobrepostas são recusadas.
- Bloqueie um intervalo com início e fim no fuso da clínica. A agenda conserva o instante de cada ponta em milissegundos UTC. Intervalos usam `[início, fim)`. Bloqueios adjacentes são aceitos. A liberação retira o bloqueio da oferta e conserva seu registro.
- Limites internos de expediente em horários repetidos ou inexistentes são omitidos no dia afetado, com aviso. Meia-noite e `24:00` são os limites civis do dia, inclusive em dias com 23 ou 25 horas. Uma data civil inteira pulada não tem ofertas. Horários manuais ambíguos ou inexistentes exigem escolher outra hora. A interface mostra data local e deslocamento UTC em ambas as pontas.
- As ofertas começam a cada 15 minutos a partir do início de cada faixa válida. A duração do serviço é medida em minutos decorridos. O intervalo inteiro deve caber na faixa e não pode cruzar um bloqueio. Uma oferta é uma consulta da capacidade configurada. Para administrar entradas operacionais, selecione a data da clínica na interface.
- Alterar o expediente lista bloqueios ainda vigentes que perderam cobertura com a revisão e conserva esses bloqueios. No dia correspondente, um bloqueio fora do expediente fica marcado para revisão. A supervisão decide se deve mantê-lo, liberá-lo ou ajustar o expediente.

## Contrato de persistência e integração

A migração 008 adiciona configuração, profissional, serviços, faixas semanais e bloqueios em InnoDB. A configuração começa sem fuso e sem cadastros. Não importa agenda, clínica ou dados do CRM. Verifique a instalação da 008 pelo migrador antes de disponibilizar o app candidato. O ensaio de corte em ambiente equivalente está previsto no PREC-204. A aprovação do fluxo nativo para a clínica e a fonte oficial de agenda também permanecem decisões do projeto.

A API em `/api/agenda` segue a autenticação da aplicação e exige origem autorizada para escritas. A consulta diária usa `GET /api/agenda/professionals/:professionalId/day?date=AAAA-MM-DD&serviceId=UUID`. Retorna limites do dia, faixas, bloqueios, serviços e ofertas. Datas de 2000 a 2099, duração de 1 a 1440 minutos e bloqueios de até 366 dias são os limites desta interface. A revisão do profissional acompanha alterações de nome, duração, expediente e bloqueios. A API rejeita edições disparadas por uma versão anterior da tela.

O registro do profissional é a linha estável de bloqueio de capacidade. Toda alteração relevante adquire `lockProfessional(conn, id)` com `FOR UPDATE` dentro de uma transação, inclusive com intervalos vazios. Expediente, duração e bloqueios são consultados sob esse mesmo bloqueio. O PREC-202 deverá adquirir a mesma linha antes de ler e alterar a capacidade, revalidar serviço e expediente e cruzar bloqueios e reservas ativas. A proteção vale para todos os caminhos de escrita de capacidade. O helper de intervalos pode comparar revisões com compromissos persistidos quando houver reservas.

O contrato para o PREC-202 é gravar `serviceId`, `startMs`, `endMs` e a duração conferida naquela reserva. O cálculo futuro de ocupação usa o intervalo gravado. Editar a duração no catálogo altera as próximas ofertas do PREC-201. A preservação de reservas existentes e o conflito de escala com reservas aguardam os registros e fluxos dos PREC-202/203. Este ensaio cobre conflitos com bloqueios persistidos. Mensagens e notificações dependem dos itens seguintes do roadmap.
