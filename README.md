# FinControl - Gestão Financeira

Sistema privado de finanças mensais com **FastAPI (Python 3.12) + Vercel + Supabase PostgreSQL/Auth**.

Projetado para uma instalação pequena, como finanças pessoais ou familiares, com administrador e pessoas convidadas. Não usa SQLite, arquivos locais de banco nem processos persistentes na Vercel.

## O que já funciona

- Autenticação por e-mail/senha via Supabase Auth, sem tela de cadastro público.
- Acesso liberado somente após cadastro na lista `app_users`; usuários desativados perdem o acesso aos dados.
- Administrador: todos os lançamentos, regras recorrentes, categorias, convites e ativação/desativação de usuários.
- Membro: consultar relatórios e incluir/editar/quitar lançamentos, inclusive um mês isolado de uma recorrência.
- Receitas, despesas, categorias, valores previstos e realizados, pendências, gráficos e comparação anual.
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

**Dados históricos preservados:** receitas já gravadas com status *Recebido* continuam recebidas, inclusive com suas datas originais. As receitas recorrentes que antes apareciam como recebidas automaticamente, mas **nunca foram gravadas como ocorrência**, passam a aparecer *A receber* até que sejam confirmadas. A migração 004 não apaga nem reclassifica registros.

**Importante para quem já usou a versão anterior:** alterações feitas pelo antigo botão **Revisar** podem ter criado uma segunda regra, porque esse era o comportamento anterior do sistema. A atualização **não apaga nem une essas regras automaticamente**, evitando mudar o histórico financeiro sem sua confirmação. É possível encerrar a regra indesejada e depois avaliar a consolidação com cuidado. Se duas regras tiverem períodos diferentes, editar uma não altera a outra.

## 1. Criar e preparar o Supabase

1. Crie um projeto em [Supabase](https://supabase.com/dashboard). O banco do Supabase é **PostgreSQL**, e não MySQL.
2. Abra **SQL Editor** e execute integralmente `supabase/schema.sql` uma vez (para uma instalação nova). Para um banco já existente da versão 1.0/1.1, veja a migração indicada abaixo.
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

*Esta seção registra o comportamento da v1.3. Na versão atual (v1.6), a receita não é mais recebida automaticamente; após instalar as migrações antigas, execute também a 004.*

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

## Segurança e cuidados operacionais

- **Sem cadastro público**, com whitelist de usuários, status ativo e autorização por perfil.
- **RLS aplicado em todas as quatro tabelas** e permissões SQL explícitas. Mesmo que alguém tente acessar o REST do Supabase diretamente, as políticas exigem aprovação.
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
supabase/migrations/      atualizações incrementais para bancos existentes
tests/                   testes automatizados
vercel.json              configuração para deploy
```

### Limites da primeira versão

- Não há importação OFX, integração bancária, anexos de comprovantes ou geração de PDF; exportação CSV já está disponível.
- O sistema usa um **caixa financeiro compartilhado** entre usuários autorizados. Separação de carteiras pessoais/família e permissões por carteira podem ser adicionadas depois, caso desejado.
- Sem credenciais de um projeto real Supabase e conta Vercel, testes locais não comprovam a integração com serviços remotos. É necessário executar o roteiro de homologação acima antes do uso em produção.
