# FinControl - Gestão Financeira

Sistema privado de finanças mensais do casal com **FastAPI (Python 3.12) + Vercel + Supabase PostgreSQL/Auth**.

Projetado para uma instalação pequena, como finanças pessoais ou familiares, com administrador e pessoas convidadas. Não usa SQLite, arquivos locais de banco nem processos persistentes na Vercel.

## O que já funciona

- Autenticação por e-mail/senha via Supabase Auth, sem tela de cadastro público.
- Acesso liberado somente após cadastro na lista `app_users`; usuários desativados perdem o acesso aos dados.
- Administrador: todos os lançamentos, regras recorrentes, categorias, convites e ativação/desativação de usuários.
- Membro: consultar relatórios e incluir/editar/quitar lançamentos, inclusive um mês isolado de uma recorrência.
- Receitas, despesas, categorias, valores previstos e realizados, pendências, gráficos e comparação anual.
- **v1.9 — recebimentos parciais:** cadastre uma receita pelo valor total e registre diversos Pix/transferências com data e observação. O recebido e o pendente são calculados pelas parcelas, sem cadastrar a mesma receita várias vezes. Recebimentos indevidos podem ser estornados com histórico preservado.
- **v1.9 — exclusão lógica:** receitas e despesas podem ser excluídas a partir do mês atual ou futuro; nada é apagado fisicamente. Relatórios de meses anteriores permanecem iguais. Recorrências deixam de aparecer desde o corte, inclusive seus meses futuros já salvos e ainda pendentes.
- **v1.9.3 — recálculo de despesas fixas:** ao editar uma despesa fixa, o novo valor passa a valer no mês atual e nos próximos. Além dos lançamentos pendentes com o valor padrão, é possível sincronizar os que já tiveram ajuste manual — inclusive ao salvar novamente o mesmo valor. Histórico de meses anteriores e contas quitadas permanece protegido.
- **v1.9.4 — quanto sobrou e o que falta pagar:** a visão geral separa o saldo realizado (`recebido − pago`), o total das contas ainda pendentes e o saldo que restaria se essas contas fossem quitadas agora (`recebido − pago − a pagar`). Receitas ainda não recebidas aparecem à parte e não aumentam artificialmente o dinheiro disponível. Todos os números usam a competência do mês selecionado, sem misturar saldos de outros meses.
- **v1.9.5 — correção HTTP 422 ao dar baixa:** ao quitar ou reabrir um lançamento avulso, o frontend não envia mais o campo `skipped` para a rota de edição comum, pois a validação da API aceita esse campo somente em ocorrências recorrentes. As recorrências continuam podendo ser ignoradas/restauradas individualmente. Esta atualização não exige migração SQL.
- **v1.10.0 — FinControl Pocket (somente no celular):** tela inicial mobile com destaque ao dinheiro recebido menos pago, contas a pagar, receitas a receber, projeção após quitar pendências e próximas despesas. Atalhos de um toque para **Receita**, **Despesa** e **Receber +** (escolha de uma receita existente para registrar entrada parcial). Menu inferior com quatro seções e cartões de lançamentos com as mesmas ações da tabela, sem modificar a disposição de desktop. Os dados e as regras financeiras continuam os mesmos; não há migration nova.
- **Finanças do casal (v1.8)**: identifique de quem vêm os salários e freelances, mas **todas as receitas são somadas em um único orçamento**, que paga todas as despesas da família por seu valor integral.
- Cards de renda por pessoa no dashboard, filtro das receitas por origem, identificação dos salários recorrentes, relatório anual de receitas por pessoa e CSV com a origem da receita. **Nenhuma conta precisa ser dividida por percentual ou responsabilidade individual.**
- Dashboard com **gráfico anual vetorial** ajustado às receitas/despesas por mês e **gráfico de rosca** de despesas por categoria, com valores e percentuais.
- **Paginação dos lançamentos** na visão geral (7 registros por página) e na listagem completa (10, 20 ou 50 por página), com contagem de registros e navegação anterior/próxima. Busca e filtros consideram todos os lançamentos do mês, não apenas a página visível.
- Categorias com ícones associados ao nome (Salário, Moradia, Assinaturas etc.) e listas de **receitas fixas** e **despesas fixas** separadas.
- **Receitas têm controle de recebimento**, como as despesas: `A receber → Receber → Recebido`, com opção de desfazer. Receitas recorrentes ficam a receber em cada mês até a confirmação individual; despesas continuam `Pendente → Dar baixa → Quitado`.
- Lançamentos avulsos e regras recorrentes mensais com vencimento de dia 1–31, início e término opcionais.
- Quitação ou ajuste de uma recorrência em um mês sem alterar outros meses.
- **Editar** uma recorrência existente altera a mesma regra, sem duplicar linhas. Ocorrências mensais já salvas mantêm os seus valores.
- **Encerrar** uma recorrência a partir do mês selecionado, inclusive se tiver só um mês de vigência ou ainda não tiver começado, sem remover movimentações já registradas.
- A API de revisão histórica (`/api/recurrences/{id}/revise`) permanece disponível para integrações avançadas; a interface usa edição direta para não criar novas versões por engano.
- Exportação CSV compatível com Excel em português (UTF-8 com BOM, ponto e vírgula como separador).
- Responsividade, busca, filtros, estados de loading e mensagens de erro.

### Como funciona a recorrência

Uma regra de internet de R$ 139,90 iniciada em janeiro aparece automaticamente nos meses seguintes, sem criar 12 lançamentos físicos por ano. Os meses são calculados na consulta. Se outubro for pago com desconto de R$ 10, o sistema salva **somente a ocorrência de outubro** por R$ 129,90, preservando novembro e demais competências. Mês com dia de vencimento inexistente usa o último dia (ex.: 31 de fevereiro vira 28/29).

Ao clicar em **Editar**, o valor é atualizado **na mesma recorrência** e passa a valer nas competências projetadas por aquela regra, inclusive meses anteriores sem lançamento salvo. Os meses que já possuem uma ocorrência registrada (por exemplo, pagamento ou ajuste) mantêm o valor gravado. A edição não altera o intervalo de vigência original.

O botão **Encerrar** interrompe novas projeções a partir do mês em que você estiver navegando, ou do início da regra quando ela ainda não começou. Assim, também é possível cancelar uma recorrência agendada antes do primeiro mês. Ocorrências futuras já registradas, como pagamentos antecipados, continuam visíveis e editáveis.

### Receitas a receber × despesas a pagar

Na v1.6, uma receita avulsa pode ser cadastrada como **A receber** ou **Recebido**, com data opcional de recebimento (padrão: data atual ao confirmar). Uma regra fixa, como salário, aparece **A receber** em cada competência até que o usuário clique em **Receber** ou escolha *Recebido* ao editar o lançamento. Apenas o mês confirmado é salvo, sem modificar os demais.

O card de *Receitas previstas* soma todas as receitas cadastradas e projetadas; o indicador *Recebido* contabiliza somente as confirmadas. *Pendências do mês* considera tanto receitas a receber quanto despesas a pagar, e o saldo realizado considera apenas receitas recebidas e despesas quitadas. Os relatórios CSV distinguem **A receber / Recebido** para receitas e **Pendente / Quitado** para despesas.

**Novo resumo do dinheiro realizado (v1.9.4):** na Visão geral, o bloco **Quanto sobrou e o que falta pagar** mostra três informações: (1) recebido menos pago; (2) soma das despesas ainda pendentes; (3) saldo realizado após abater todas as despesas pendentes. Por exemplo, se foram recebidos R$ 4.816,00 e pagos R$ 2.859,37, o saldo realizado é R$ 1.956,63; com R$ 2.870,89 ainda a pagar, o saldo após quitar essas contas seria **−R$ 914,26**. Receitas futuras, como R$ 465,00 ainda a receber, são mostradas separadamente. O **saldo previsto** continua incluindo todas as receitas/despesas do mês. A atualização **não requer nova migração SQL** após a 008; atualize o código e publique novamente na Vercel, preservando as variáveis de ambiente.

**Dados históricos preservados:** receitas já gravadas com status *Recebido* continuam recebidas, inclusive com suas datas originais. As receitas recorrentes que antes apareciam como recebidas automaticamente, mas **nunca foram gravadas como ocorrência**, passam a aparecer *A receber* até que sejam confirmadas. A migração 004 não apaga nem reclassifica registros.

**Importante para quem já usou a versão anterior:** alterações feitas pelo antigo botão **Revisar** podem ter criado uma segunda regra, porque esse era o comportamento anterior do sistema. A atualização **não apaga nem une essas regras automaticamente**, evitando mudar o histórico financeiro sem sua confirmação. É possível encerrar a regra indesejada e depois avaliar a consolidação com cuidado. Se duas regras tiverem períodos diferentes, editar uma não altera a outra.

### Financeiro do casal — um caixa único para os dois (v1.8)

O sistema identifica os salários e freelances de cada pessoa para mostrar **de onde vem o dinheiro**, mas o orçamento é conjunto: todas as contas são pagas pela renda total disponível. Não existe um saldo individual a ser usado para atribuir partes de cada despesa.

Exemplo informado para o casal:

| Informação | Valor |
| --- | ---: |
| Seu salário | R$ 2.000,00 |
| Salário da esposa | R$ 3.000,00 |
| **Total disponível** | **R$ 5.000,00** |
| Todas as despesas do casal | R$ 4.000,00 |
| **Saldo previsto do casal** | **R$ 1.000,00** |

Registre o apartamento pelo **valor integral da conta**, sem dividir em R$ 730 por pessoa. Faça o mesmo com mercado, internet, energia e demais despesas. Salários e freelancers podem ser receitas recorrentes ou avulsas, identificadas por quem as recebe; o saldo final usa a soma de tudo.

As pessoas financeiras são independentes de usuários de login: você pode cadastrar o nome da esposa antes do convite, e ela só terá acesso ao painel quando receber um convite de usuário válido pelo administrador. Usuários autorizados compartilham o mesmo orçamento e veem os dados do casal; **não são contas financeiras isoladas**. Somente o administrador altera os nomes financeiros e as regras recorrentes, enquanto membros podem registrar e editar lançamentos mensais.

**Situação de pagamento:** a baixa/recebimento continua sendo feita por conta completa. Quando uma despesa for paga, marque o lançamento como *Quitado*; o sistema não controla qual cônjuge transferiu dinheiro para o pagamento.

**Dados já existentes:** todas as contas anteriores continuam compondo o orçamento total e não precisam ser editadas. Apenas receitas antigas que ainda não tiverem uma pessoa identificada aparecerão no aviso de *receitas sem origem*; você pode editar o salário ou freelance para indicar quem o recebeu. Se você chegou a usar a v1.7, suas antigas divisões de despesas são mantidas tecnicamente no banco por compatibilidade histórica, mas não entram nos cálculos pessoais nem aparecem na interface v1.8. Nunca reaplique o script de criação inicial do banco em uma base já usada.

## 1. Criar e preparar o Supabase

1. Crie um projeto em [Supabase](https://supabase.com/dashboard). O banco do Supabase é **PostgreSQL**, e não MySQL.
2. Abra **SQL Editor** e execute integralmente `supabase/schema.sql` uma vez (para uma instalação nova); em seguida, execute **`supabase/migrations/006_partial_receipts_and_archiving.sql`** para ativar as funcionalidades v1.9. O esquema inicial inclui os recursos anteriores até a v1.8, e a migração 006 acrescenta os novos recursos. Para um banco já existente, veja a migração indicada abaixo.
3. Em **Authentication → Providers → Email**, configure o login por e-mail/senha e **desabilite novos cadastros públicos (signups)**. Esta aplicação aceita apenas usuários previamente cadastrados pelo administrador.
4. Em **Authentication → URL Configuration**:
   - Site URL: `https://SEU-PROJETO.vercel.app` (ou domínio personalizado).
   - Redirect URLs: adicione exatamente `https://SEU-PROJETO.vercel.app/activate` e, se necessário, `http://127.0.0.1:8000/activate` para testes locais.
5. Em **Authentication → SMTP Settings**, configure um servidor SMTP confiável caso queira enviar convites e recuperações de senha a e-mails externos. Sem SMTP adequado, o sistema financeiro continuará funcionando para o administrador, mas convites e resets podem não ser entregues.

### Criar o primeiro administrador

Como não existe cadastro público, o primeiro administrador é criado manualmente:

1. No Supabase, abra **Authentication → Users → Add user** e crie o usuário com seu e-mail e uma senha forte, marcando o e-mail como confirmado quando aplicável.
2. No SQL Editor, execute **após substituir seu e-mail**:

```sql
insert into public.app_users (id, email, full_name, role)
select id, email, 'Administrador', 'admin'
from auth.users
where lower(email) = lower('seu-email@exemplo.com')
on conflict (id) do nothing;
```

3. Faça login na aplicação com esse e-mail e senha. Os novos membros podem ser convidados no menu **Usuários e acesso**.

### Histórico: atualizar uma instalação antiga para v1.3

1. Faça um backup/exportação do banco de homologação antes de alterar o esquema.
2. Se ainda não tiver aplicado a versão 1.2, no **Supabase → SQL Editor** execute `supabase/migrations/002_recurrence_edit_and_stop.sql`.
3. Depois, execute **`supabase/migrations/003_income_received.sql`**. Essa migração atualiza receitas antigas que ainda estejam pendentes para *Recebido*, usando a data de vencimento/recebimento cadastrada quando não havia data de quitação. Nenhuma receita é excluída; receitas ignoradas continuam ignoradas.
4. Atualize os arquivos Python/JS/CSS da aplicação preservando suas variáveis `.env`. Reinicie o servidor WSL ou publique a nova versão na Vercel.
5. Teste: editar uma recorrência não cria outra linha; encerrá-la funciona mesmo com um mês só; receitas exibem *Recebido* sem botão de baixa e despesas mantêm a baixa manual.

**Execute as migrações pendentes na ordem numérica antes de iniciar a v1.3** no banco existente. Não é necessário recriar seu administrador nem repetir a criação das tabelas.

*Esta seção registra o comportamento da v1.3. Na versão atual (v1.8), a receita não é mais recebida automaticamente; após instalar as migrações antigas, execute também a 004 e a 005.*

> É possível promover manualmente outro administrador via SQL Editor, após verificar sua identidade. O painel não oferece promoção de cargo, justamente para evitar escalonamento acidental de permissões.

## 2. Variáveis de ambiente

Copie `.env.example` para `.env` no desenvolvimento e preencha:

| Variável | Exemplo | Finalidade |
|---|---|---|
| `SUPABASE_URL` | `https://abc.supabase.co` | URL da API do projeto |
| `SUPABASE_ANON_KEY` | `sb_publishable_...` ou chave `anon` | Acesso público da API, sempre com JWT do usuário |
| `SUPABASE_SERVICE_ROLE_KEY` | Chave `service_role` do Supabase | Exclusivamente no servidor, para criar/desativar usuários |
| `APP_BASE_URL` | `https://seu-projeto.vercel.app` | Origem permitida, cookies e redirecionamentos de e-mail |
| `APP_ENV` | `production` | Cookies marcados como Secure na Vercel |

**Nunca inclua `.env` no Git**. A chave `service_role` bypassa as políticas RLS e não deve aparecer em HTML, JavaScript, logs, cookies nem arquivos publicados. O arquivo `.gitignore` já bloqueia `.env`.

### Atualizar da v1.3 para v1.4

Esta atualização aprimora exclusivamente a interface e os gráficos: usa SVG sem estilos embutidos, compatível com a política CSP `style-src 'self'`, adiciona ícones de categoria e separa as listas de recorrências. **Não é preciso executar nova migração SQL na v1.4.** Atualize os arquivos da aplicação no WSL/Vercel e reinicie, preservando `.env` e o Supabase. Se estiver vindo de versão anterior à v1.3, execute antes as migrações `002` e `003` listadas acima.

### Atualizar da v1.4 para v1.5

Adicionada paginação na tabela **Lançamentos deste mês**, na visão geral, e em **Lançamentos**, com seleção de 10/20/50 registros por página. Ao mudar o mês ou os filtros, a página volta à primeira; ao editar/excluir um lançamento, a página atual se ajusta à quantidade disponível. Todos os dados continuam carregados para o mês pelo mesmo endpoint, e **não é necessária nenhuma migração SQL**. Substitua os arquivos da aplicação no WSL/Vercel, reinicie e force a atualização do navegador com `Ctrl+F5`. Mantenha seu `.env` e dados Supabase. Se ainda não aplicou as migrações `002` e `003`, faça isso primeiro.

### Atualizar da v1.5 para v1.6 — receitas com recebimento manual

**Obrigatório para bancos Supabase já existentes:** antes de publicar o código v1.6 na Vercel, faça backup do banco e execute **`supabase/migrations/004_income_settlement_control.sql`** no **SQL Editor** do mesmo projeto Supabase usado pelo FinControl. O script é seguro para reexecução: remove apenas a restrição que obrigava todas as receitas a estarem recebidas, sem atualizar ou remover linhas existentes.

Depois, atualize a pasta de código no seu repositório WSL/GitHub (preservando `.env`) e publique com:

```bash
git status
git add .
git commit -m "feat: controle de recebimento de receitas v1.6"
git push origin main
```

Ao usar GitHub conectado à Vercel, o push da branch de produção dispara o deploy. Se o banco não receber a migração 004, **receitas pendentes não poderão ser salvas** por causa da antiga restrição SQL. Não reaplique a migração 003 após a 004: ela pertence ao comportamento antigo de recebimento automático.

Para uma instalação Supabase completamente nova, use apenas o `supabase/schema.sql` atualizado, que já permite receitas pendentes. Se vier de versões anteriores, aplique as migrações pendentes na ordem e termine pela 004.

### Atualizar da v1.6/v1.7 para v1.8 — orçamento único do casal

1. **Faça backup do seu Supabase antes de qualquer alteração.** Use o mesmo projeto do FinControl em produção e confira se já foi aplicada a migração 004. Não execute novamente a 003 após a 004.
2. Se você **ainda não aplicou** a migração 005, no **Supabase → SQL Editor** execute **`supabase/migrations/005_couple_finances.sql`** antes de publicar o código v1.8. Ela acrescenta a tabela `people`, campos de compatibilidade (incluindo a identificação de receitas) e RLS. Não apaga nem edita valores/status das contas existentes. No banco existente, cria uma primeira pessoa com o nome do administrador, se ainda não houver nenhuma. Se a 005 já foi aplicada ao testar a v1.7, **não é necessário repeti-la**: a mudança v1.7 → v1.8 não exige nova migração.
3. Atualize os arquivos do FinControl em sua pasta WSL, sem substituir `.env`, e envie a nova versão ao repositório privado:

   ```bash
   git status
   git add .
   git commit -m "feat: caixa unico compartilhado do casal v1.8"
   git push origin main
   ```

4. Aguarde o deploy da Vercel. Acesse **Usuários e acesso → Pessoas do financeiro**, confira o nome já cadastrado e clique **Adicionar pessoa** para cadastrar a esposa. Esse cadastro identifica a origem das receitas, mas **não cria login**.
5. Para que ela acesse com e-mail e senha, use **Usuários e acesso → Convidar usuário** (o acesso será inicialmente como *Membro*). O convite deve chegar ao e-mail dela e ela define sua própria senha.
6. Registre uma receita de **R$ 2.000,00** para você e outra de **R$ 3.000,00** para sua esposa. Depois, adicione uma ou mais despesas que somem **R$ 4.000,00**. Confira **R$ 5.000,00** de receitas, **R$ 4.000,00** de despesas e **R$ 1.000,00** de saldo previsto **para o casal**. Teste também a projeção de uma conta recorrente no mês seguinte e a quitação de somente um mês.

**Atenção:** o código v1.8 exige a migração 005. Se você publicar o código antes dela, o dashboard poderá falhar ao consultar a tabela de pessoas. Não crie uma nova instância do Supabase para o deploy da versão existente, pois os dados financeiros estão na base atual.

### Atualizar da v1.8 para v1.9 — parciais e exclusão sem apagar histórico

**Correção v1.9.1:** o script 006 usa condições `IF` explícitas no gatilho de validação dos recebimentos, evitando uma expressão `CASE` complexa na migração. Execute o **arquivo inteiro**, incluindo o `begin;` inicial e o `commit;` final. No SQL Editor do Supabase, remova qualquer seleção de texto parcial antes de clicar em **Run**; executar somente parte de uma função causa `syntax error at end of input`.

**Correção v1.9.2:** para que a alteração de valor em despesas fixas entre no total do mês, execute também **`supabase/migrations/007_recurrence_amount_history.sql`** depois da 006 e antes de atualizar o código. A nova função SQL edita a regra e os meses pendentes numa única transação, sem duplicar recorrências. O histórico do valor previsto em meses anteriores é preservado. Não execute novamente as migrações antigas.

**Correção v1.9.3 (recomendada):** execute também **`supabase/migrations/008_sync_edited_recurring_expenses.sql`** depois da 007. O novo controle **Recalcular também os lançamentos pendentes já ajustados** vem marcado ao editar uma despesa fixa. Ele atualiza, numa única transação, inclusive os meses pendentes cujo valor foi personalizado e aqueles que ficaram defasados numa edição anterior, mesmo quando o valor atual da regra já é igual ao informado. Desmarque-o se quiser preservar os ajustes individuais dos meses pendentes. Meses anteriores, meses quitados, ignorados ou excluídos logicamente nunca são alterados pela sincronização. Na lista de recorrências, o valor exibido corresponde ao lançamento efetivo do mês, com uma observação quando difere da regra.

**Despesas extras no mês:** o campo **Valor** ao editar uma despesa fixa representa o *novo total mensal*, e não um acréscimo. Se houver um gasto adicional apenas neste mês (inclusive após quitar a conta fixa), use **+ Gasto extra** na respectiva despesa fixa. Informe somente o acréscimo: ele cria um **lançamento independente**, somado ao total do painel e dos relatórios, sem duplicar nem reabrir a recorrência quitada. O atalho aceita o mês atual ou meses futuros para preservar o histórico anterior.

Para confirmar que o novo frontend foi publicado, procure **FinControl v1.9.3** na parte inferior do menu lateral. Na Vercel, mantenha o mesmo Supabase de produção e publique **somente depois de executar a migração 008**. A migração altera apenas a função transacional; ela não recalcula valores automaticamente ao ser executada. Após publicar, abra a despesa fixa e clique **Salvar alterações**, deixando a opção de recálculo marcada. Faça antes um backup do Supabase.

**Teste específico:** uma despesa fixa de R$ 500,00 que passe para R$ 650,00 deve aparecer como R$ 650,00 no mês atual e nos próximos meses ainda pendentes; se houver outra despesa fixa de R$ 180,00, o painel deve somar **R$ 830,00**. Um mês anterior com R$ 500,00 continua em R$ 500,00. Uma parcela quitada e uma parcela com desconto personalizado não são alteradas automaticamente; para mudar essas parcelas, edite cada lançamento mensalmente. O ajuste de regra usa o mês atual do servidor (horário de Brasília), mesmo se você estiver visualizando outro mês no calendário.

1. **Faça backup da base Supabase.** Confirme que a migração 005 já foi aplicada no banco que será usado pelos testes e posteriormente pela Vercel.
2. No **Supabase → SQL Editor**, execute **`supabase/migrations/006_partial_receipts_and_archiving.sql`**. Execute este script antes de iniciar o código v1.9. Ele acrescenta `income_receipts` (com RLS), funções SQL transacionais para registro/estorno, metadados `archived_from/archived_at/archived_by` e retira a permissão de exclusão física de lançamentos para usuários autenticados. Não apaga nem reclassifica receitas ou despesas antigas.
3. Atualize os arquivos da aplicação no WSL, preservando seu `.env`. Inicie normalmente com `uvicorn app:app --reload --host 127.0.0.1 --port 8010`, desde que `APP_BASE_URL=http://127.0.0.1:8010` e `APP_ENV=development` estejam corretamente configurados.
4. **Teste com dados fictícios em um Supabase de homologação separado.** Cadastre um freelance de R$ 1.500,00 como *A receber*. No lançamento, clique **Receber**, registre R$ 400,00, depois R$ 600,00. O relatório deve exibir previsto R$ 1.500,00, recebido R$ 1.000,00 e a receber R$ 500,00. Registre os últimos R$ 500,00 para concluir; estorne uma parcela e confira o recálculo.
5. Selecione o mês atual e clique **Excluir** em uma despesa ou receita pendente. O sistema marca a data efetiva de exclusão, mas não faz `DELETE` no banco. Marque **Mostrar excluídos** na tela Lançamentos para conferir o registro. Nas recorrências, escolha **Excluir** a partir do mês desejado; confira relatórios dos meses anteriores e posteriores.
6. Para publicar, mantenha a mesma base Supabase já migrada na Vercel e faça `git status`, `git add .`, `git commit -m "feat: recebimentos parciais e exclusao logica v1.9"` e `git push origin main` no repositório privado existente.

**Regra financeira dos recebimentos:** cada receita continua tendo **um valor previsto total** e uma única competência. Cada recebimento parcial possui valor, data e histórico próprio. Recebido = soma dos recebimentos ativos; a receber = valor total − recebido; saldo realizado = recebido do casal − despesas quitadas. Um estorno preserva a parcela como *estornada* e retira seu valor do recebido. Valores antigos marcados como *Recebido* antes da v1.9 permanecem integralmente recebidos, sem conversão automática em parcelas; se quiser fracionar um registro antigo, primeiro use **Desfazer** para reabri-lo.

**Regra temporal da exclusão:** como os relatórios do FinControl são mensais, o corte é pela **competência (mês)**, e não por um dia dentro do mês. Só é possível cortar a partir do mês atual ou de um futuro, para que relatórios de meses anteriores não mudem. Uma conta avulsa pertence a um único mês; se esse mês já passou, ela continua no histórico e não há projeções futuras para excluir. Em uma recorrência, projeções e ocorrências pendentes a partir do corte deixam de compor os relatórios; os registros físicos continuam no banco. Se houver pagamentos ou recebimentos confirmados a partir do mês de corte, estorne/reabra primeiro para não ocultar valores efetivamente movimentados.

**Atenção à competência versus data de recebimento:** o painel e o relatório anual exibem os recebimentos no mês de competência da receita, incluindo parcelas com data de recebimento em outro mês. As datas individuais ficam no histórico e no CSV. Não se trata ainda de um demonstrativo de fluxo de caixa por data bancária; se isso for necessário, implemente um relatório de caixa separado.

## 3. Desenvolvimento local (WSL/Linux)

```bash
cd financeiro_vercel_supabase
python3.12 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
cp .env.example .env
# edite .env e configure as credenciais acima
uvicorn app:app --reload --host 127.0.0.1 --port 8000
```

Abra `http://127.0.0.1:8000/login`. Se usar outra porta ou endereço, atualize `APP_BASE_URL` e Redirect URLs do Supabase. Evite expor `uvicorn --reload` na rede pública.

## 4. Publicar na Vercel

1. Coloque **o conteúdo desta pasta** em um repositório Git (raiz do projeto Vercel).
2. Na Vercel, escolha **Add New → Project → Import Git Repository**.
3. O framework **FastAPI** deve ser detectado automaticamente (`app.py` como entrypoint). O projeto inclui `vercel.json` com limite de função de 30 segundos e `.python-version` com Python 3.12.
4. Em **Settings → Environment Variables**, configure as cinco variáveis da tabela. `APP_BASE_URL` deve ser a URL HTTPS real do deploy, sem barra final.
5. Faça deploy. A Vercel serve as rotas Python e o FastAPI disponibiliza as telas e arquivos da interface.
6. Confira os redirecionamentos no Supabase e teste o login do administrador antes de convidar outras pessoas.

Caso utilize um domínio próprio, atualize `APP_BASE_URL` e as URLs permitidas no Supabase para usar **a mesma origem HTTPS**. Pré-visualizações Vercel em subdomínios diferentes não devem ser usadas para criar lançamentos sem configurar a origem correspondente.

## 5. Testes

```bash
pip install pytest
PYTEST_DISABLE_PLUGIN_AUTOLOAD=1 python -m pytest -q
node --check static/app.js
node --check static/finance_viz.js
node --check static/entry_pagination.js
node tests/test_viz.cjs
node tests/test_pagination.cjs
node tests/test_income_ui.cjs
node --check static/auth.js
```

Os testes locais verificam cálculos monetários, recorrências, exclusões mensais, dados previstos/realizados, API, proteção CSRF, separação de permissões e ausência de sessão para usuário sem autorização.

**Antes de uso financeiro real**, faça também o teste integrado em um Supabase de homologação separado do ambiente de produção:

1. Administrador entra e cria uma receita fixa e despesa fixa.
2. Membro convidado define senha, entra e consegue lançar, mas não gerencia usuários/recorrências.
3. Usuário **não autorizado** do Supabase Auth não entra na aplicação; usuário desativado perde acesso.
4. Lançamento recorrente de dia 31 vence no último dia de fevereiro.
5. Quitar outubro não altera novembro; editar uma regra atualiza suas projeções sem criar outra; a competência quitada continua com o valor salvo.
6. Encerrar uma recorrência de um só mês e uma recorrência que começaria no futuro: ambas deixam de gerar novas previsões, sem apagar os lançamentos já persistidos.
7. Receita nova aparece como *A receber* e pode ser marcada *Recebido*, com data; desfazer o recebimento deve retornar para *A receber*.
8. Salário recorrente confirmado em outubro permanece pendente em novembro; recebimentos já salvos antes da atualização mantêm seus status e datas.
9. Despesa pendente continua permitindo *Dar baixa* e *Reabrir*; os indicadores separam recebimentos, pagamentos e pendências.
10. Testar diretamente as tabelas Supabase com JWT de usuário sem `app_users`: SELECT/INSERT/UPDATE devem falhar pelo RLS.
11. Testar download CSV e recuperação de senha por e-mail.
12. Conferir paginação na visão geral com mais de 7 lançamentos e na página Lançamentos com mais de 10; pesquisar, filtrar, mudar o mês e apagar um registro na última página sem deixar a lista em branco.
13. Cadastrar duas pessoas; lançar receitas de R$ 2.000,00 e R$ 3.000,00, e despesas totais de R$ 4.000,00. Conferir o saldo do casal de R$ 1.000,00, sem divisão entre pagadores.
14. Editar uma recorrência do casal sem criar regra duplicada, confirmar projeções futuras e preservar lançamentos já salvos. Conferir que o filtro de pessoa seleciona apenas a origem das **receitas**, e que relatório anual e CSV mantêm as despesas compartilhadas.
15. Conferir que contas anteriores à migração continuam íntegras no orçamento do casal. Somente receitas antigas sem pessoa vinculada devem aparecer como não atribuídas no painel de renda individual.
16. Cadastrar freelance de R$ 1.500 com parcelas de R$ 400, R$ 600 e R$ 500; conferir previsão sem duplicidade, recebimento parcial, quitação integral, estorno com auditoria e bloqueio contra valor recebido acima do previsto.
17. Excluir logicamente um lançamento pendente do mês atual e uma recorrência a partir do mês seguinte; conferir mês anterior inalterado, mês seguinte sem projeção e opção **Mostrar excluídos**. Conferir que não existe mais exclusão definitiva para usuários autenticados.
18. Tentar excluir lançamento já pago ou receita parcialmente recebida: deve exigir reabertura/estorno antes da exclusão. Verificar que usuário não autenticado não consegue usar os RPCs nem ler parcelas diretamente no Supabase.

## Segurança e cuidados operacionais

- **Sem cadastro público**, com whitelist de usuários, status ativo e autorização por perfil.
- **RLS aplicado nas seis tabelas** (`app_users`, `people`, `categories`, `recurrences`, `entries`, `income_receipts`) e permissões SQL explícitas. Mesmo que alguém tente acessar o REST do Supabase diretamente, as políticas exigem aprovação. A tabela `income_receipts` oferece apenas SELECT ao usuário autenticado; registro e estorno ocorrem por funções SQL com validação de acesso e bloqueio transacional.
- A aplicação mantém access/refresh tokens em **cookies HttpOnly**. As operações de escrita exigem token anti-CSRF e validação de origem; a chave administrativa permanece apenas no backend.
- Senhas são validadas pelo Supabase Auth, não armazenadas pela aplicação.
- Valores financeiros são somados com `Decimal` no Python e gravados em `numeric(14,2)` no PostgreSQL.
- A aplicação não usa serviços pagos de pagamentos, não movimenta dinheiro nem acessa contas bancárias; é um **controle manual de receitas/despesas**.
- Configure backups do Supabase, MFA para contas administrativas quando possível, rate limiting e monitoramento de logs antes de tratar o sistema como operação financeira crítica.
- A Vercel executa funções sem estado: nenhuma informação financeira é gravada no disco da função.

## Estrutura

```text
app.py                   API, login, cookies, autorização e rotas
finance_core.py          cálculo financeiro e recorrências
static/index.html        dashboard privado
static/login.html        login
static/activate.html     senha de convite/recuperação
static/app.css           visual responsivo
static/app.js            interface e consumo da API
static/finance_viz.js    gráficos vetoriais e ícones das categorias
static/entry_pagination.js  paginação dos lançamentos e controle de páginas
static/auth.js           formulários de autenticação
supabase/schema.sql      tabelas, índices, RLS, funções e categorias iniciais
supabase/migrations/      atualizações incrementais (006: recebimentos parciais e exclusão lógica) para bancos existentes
tests/                   testes automatizados
vercel.json              configuração para deploy
```

### Limites da primeira versão

- Não há importação OFX, integração bancária, anexos de comprovantes ou geração de PDF; exportação CSV já está disponível.
- O sistema usa **um único caixa financeiro compartilhado** entre usuários autorizados. A pessoa associada à receita informa a origem do dinheiro; não separa saldos, contas bancárias nem responsabilidade por despesas.
- Sem credenciais de um projeto real Supabase e conta Vercel, testes locais não comprovam a integração com serviços remotos. É necessário executar o roteiro de homologação acima antes do uso em produção.
