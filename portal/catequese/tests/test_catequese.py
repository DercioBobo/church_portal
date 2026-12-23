"""
Testes dos fluxos principais da catequese.

Correr num site de TESTE (nunca em produção):
    bench --site <site_de_teste> set-config allow_tests true
    bench --site <site_de_teste> run-tests --module portal.catequese.tests.test_catequese

Cada classe cria os seus próprios dados (anos 2091/2092, fases "_Teste ...")
e o Frappe desfaz tudo no fim.
"""

import json
from unittest.mock import patch

import frappe
from frappe.tests.utils import FrappeTestCase
from frappe.utils import add_to_date, now_datetime

ANO = "2091"
ANO_SEGUINTE = "2092"
FASE_A = "_Teste Fase A"
FASE_B = "_Teste Fase B"
FASE_APOS_BAPTISMO = "1º Ano de Aprofundamento"


# ── Dados de teste ────────────────────────────────────────────────────────────

def ano(nome):
    if not frappe.db.exists("Ano Lectivo", nome):
        frappe.get_doc({"doctype": "Ano Lectivo", "ano_lectivo": int(nome)}).insert()
    return nome


def fase(nome, **campos):
    if not frappe.db.exists("Fase", nome):
        frappe.get_doc(dict({"doctype": "Fase", "nome_da_fase": nome}, **campos)).insert()
    return nome


def sacramento(nome):
    if not frappe.db.exists("Sacramento", nome):
        frappe.get_doc({"doctype": "Sacramento", "nome_do_sacramento": nome, "abreviatura": nome[:3]}).insert()
    return nome


def catecumeno(nome, **campos):
    doc = frappe.get_doc(dict({
        "doctype": "Catecumeno", "nome_completo": nome, "status": "Activo",
        "sexo": "Feminino", "data_de_nascimento": "2015-03-10", "idade": 10,
        "encarregado": "Encarregado de " + nome, "contacto": "841234567",
    }, **campos))
    doc.insert()
    return doc


def turma(fase_nome, catecumenos=(), ano_nome=ANO, **campos):
    t = frappe.get_doc(dict({
        "doctype": "Turma", "ano_lectivo": ano_nome, "fase": fase_nome,
        "dia": "Sabado", "status": "Activo",
    }, **campos))
    for c in catecumenos:
        t.append("lista_catecumenos", {"catecumeno": c.name, "estado": "Activo", "sexo": c.sexo})
    t.insert()
    for c in catecumenos:
        frappe.db.set_value("Catecumeno", c.name, {"turma": t.name, "fase": fase_nome})
    return t


def nomes_na_turma(nome_turma):
    return {r.catecumeno for r in frappe.get_doc("Turma", nome_turma).lista_catecumenos}


class BaseCatequese(FrappeTestCase):
    @classmethod
    def setUpClass(cls):
        super().setUpClass()
        frappe.set_user("Administrator")
        ano(ANO)
        ano(ANO_SEGUINTE)
        fase(FASE_A)
        fase(FASE_B)
        fase(FASE_APOS_BAPTISMO)
        for s in ("Baptismo", "Eucaristia", "Crisma"):
            sacramento(s)


# ── Inscrição ─────────────────────────────────────────────────────────────────

class TestInscricao(BaseCatequese):
    def inscricao(self, nome, **campos):
        return frappe.get_doc(dict({
            "doctype": "Inscricao", "nome_completo": nome, "fase": FASE_A,
            "sexo": "Masculino", "data_de_nascimento": "2016-05-01", "idade": 9,
            "encarregado": "Mãe", "contacto": "829999999",
        }, **campos)).insert()

    def test_com_turma_cria_catecumeno_activo_na_turma(self):
        t = turma(FASE_A)
        self.inscricao("_Teste Insc Com Turma", turma=t.name).submit()

        c = frappe.get_doc("Catecumeno", "_Teste Insc Com Turma")
        self.assertEqual(c.status, "Activo")
        self.assertEqual(c.turma, t.name)
        self.assertIn(c.name, nomes_na_turma(t.name))

    def test_sem_turma_fica_pendente(self):
        self.inscricao("_Teste Insc Sem Turma").submit()
        c = frappe.get_doc("Catecumeno", "_Teste Insc Sem Turma")
        self.assertEqual(c.status, "Pendente")
        self.assertFalse(c.turma)

    def test_transferencia_regista_paroquia_de_origem(self):
        self.inscricao("_Teste Insc Transf", transferencia=1,
                       paroquia_que_frequentava="São José").submit()
        obs = frappe.db.get_value("Catecumeno", "_Teste Insc Transf", "observacoes")
        self.assertIn("São José", obs)

    def test_procurar_familia_pelo_contacto(self):
        from portal.catequese.inscricao_utils import procurar_familia

        catecumeno("_Teste Fam Um", encarregado="Ana Família", contacto="+258 86 700 1122 / 829999999", residencia="Liberdade")
        i = self.inscricao("_Teste Fam Dois", encarregado="ana  familia", contacto="867001122", residencia="")
        familias = procurar_familia("86 700 11 22")
        self.assertEqual(len(familias), 1)
        self.assertEqual({p["nome"] for p in familias[0]["pessoas"]}, {"_Teste Fam Um", "_Teste Fam Dois"})
        self.assertEqual(familias[0]["dados"]["residencia"], "Liberdade")
        self.assertEqual([p["nome"] for p in procurar_familia("867001122", i.name)[0]["pessoas"]], ["_Teste Fam Um"])
        self.assertEqual(procurar_familia("123"), [])

    def test_ficha_leva_os_pais_e_a_ficha_entregue(self):
        self.inscricao("_Teste Insc Pais", nome_da_mae="Mãe Teste", contacto_da_mae="841111111", ficha_de_catecumenato=1).submit()
        c = frappe.get_doc("Catecumeno", "_Teste Insc Pais")
        self.assertEqual((c.nome_da_mae, c.contacto_da_mae, c.ficha_de_catecumeno), ("Mãe Teste", "841111111", 1))
        self.assertEqual(c.comunidade, "Assunção")   # por omissão, a sede
        self.inscricao("_Teste Insc Santa Ana", comunidade="Santa Ana").submit()
        self.assertEqual(frappe.db.get_value("Catecumeno", "_Teste Insc Santa Ana", "comunidade"), "Santa Ana")

    def test_ficha_online(self):
        from portal.catequese.inscricao_online import registar
        from portal.catequese.page.inscricoes_online.inscricoes_online import confirmar, definir, get_dados

        familia = {"nome": "ANA TESTE", "relacao": "Mãe", "contacto": "+258 84 111 2222", "residencia": "Liberdade", "pai": "Rui Teste"}
        filho = {"nome": "teste online dos santos", "sexo": "Masculino", "nascimento": "2016-05-01", "baptismo": True}
        irma = {"nome": "Teste Online Irmã", "sexo": "Feminino", "nascimento": "2014-02-03", "transferencia": True, "paroquia": "São José"}
        ficha = {"familia": familia, "pessoas": [filho, irma]}

        definir(aberta=0)
        self.assertRaises(frappe.ValidationError, registar, ficha)
        definir(aberta=1)
        antes = frappe.db.count("Inscricao")
        feitas = registar(ficha)["inscricoes"]
        self.assertEqual([x["nome"] for x in feitas], ["Teste Online dos Santos", "Teste Online Irmã"])

        i, j = (frappe.get_doc("Inscricao", x["numero"]) for x in feitas)
        self.assertEqual((i.docstatus, i.online, i.contacto, i.encarregado, i.nome_da_mae, i.nome_do_pai),
                         (0, 1, "841112222", "Ana Teste", "Ana Teste", "Rui Teste"))
        self.assertEqual((j.transferencia, j.nova_inscricao, j.fase or None), (1, 0, None))
        self.assertFalse(frappe.db.exists("Catecumeno", i.nome_completo))   # só a coordenação é que confirma

        confirmar(i.name, FASE_A)
        c = frappe.get_doc("Catecumeno", i.nome_completo)
        self.assertEqual((c.status, c.fase, c.baptismo, c.nome_da_mae), ("Pendente", FASE_A, 1, "Ana Teste"))
        self.assertNotIn(i.name, {f.name for f in get_dados()["fichas"]})
        self.assertRaises(frappe.ValidationError, confirmar, i.name, FASE_A)

        # a mesma pessoa outra vez: entra (não se diz nada à família), mas a coordenação vê o aviso
        outra = registar({"familia": familia, "pessoas": [filho]})["inscricoes"][0]["numero"]
        r = next(f for f in get_dados()["fichas"] if f.name == outra).repetidos
        self.assertEqual([(x["nome"], x["igual"]) for x in r], [(c.name, True)])

        for mau in ({"nome": "SóUm"}, {"sexo": ""}, {"nascimento": "2016-02-31"}, {"nascimento": "2090-01-01"}):
            self.assertRaises(frappe.ValidationError, registar, {"familia": familia, "pessoas": [dict(filho, **mau)]})
        self.assertRaises(frappe.ValidationError, registar, {"familia": dict(familia, contacto="123"), "pessoas": [filho]})
        self.assertEqual(frappe.db.count("Inscricao"), antes + 3)

    def test_coordenador_faz_a_recepcao(self):
        from portal.catequese.inscricao_online import registar
        from portal.catequese.page.inscricoes_online import inscricoes_online as pagina

        def utilizador(email, papel):
            if not frappe.db.exists("User", email):
                frappe.get_doc({"doctype": "User", "email": email, "first_name": "_Teste", "send_welcome_email": 0,
                                "roles": [{"role": papel}]}).insert(ignore_permissions=True)
            return email

        pagina.definir(aberta=1)
        t = turma(FASE_A)
        numeros = [x["numero"] for x in registar({
            "familia": {"nome": "Ana Teste", "relacao": "Mãe", "contacto": "841112222", "residencia": "x"},
            "pessoas": [{"nome": f"_Teste Coord {n}".strip("_"), "sexo": "Feminino", "nascimento": "2015-01-01"}
                        for n in ("Um", "Dois")]})["inscricoes"]]
        try:
            frappe.set_user(utilizador("teste.catequista.recepcao@example.com", "Catequista"))
            self.assertRaises(frappe.PermissionError, pagina.get_dados)
            self.assertRaises(frappe.PermissionError, pagina.confirmar, numeros[0], FASE_A)

            frappe.set_user("Administrator")
            frappe.set_user(utilizador("teste.coordenador.recepcao@example.com", "Coordenador Catequese"))
            self.assertTrue(set(numeros) <= {f.name for f in pagina.get_dados()["fichas"]})
            pagina.guardar(numeros[0], {"comunidade": "Santa Ana"})
            pagina.recusar(numeros[1])
        finally:
            frappe.set_user("Administrator")
        t.ano_lectivo = frappe.db.get_value("Inscricao", numeros[0], "ano_lectivo")
        frappe.db.set_value("Turma", t.name, "ano_lectivo", t.ano_lectivo)
        try:
            frappe.set_user("teste.coordenador.recepcao@example.com")
            pagina.confirmar(numeros[0], FASE_A, t.name)
        finally:
            frappe.set_user("Administrator")
        c = frappe.get_doc("Catecumeno", "Teste Coord Um")
        self.assertEqual((c.turma, c.comunidade), (t.name, "Santa Ana"))
        self.assertIn(c.name, nomes_na_turma(t.name))
        self.assertFalse(frappe.db.exists("Inscricao", numeros[1]))

    def test_duplicado_e_recusado(self):
        catecumeno("_Teste Insc Duplicado")
        insc = self.inscricao("_Teste Insc Duplicado")
        self.assertRaises(frappe.ValidationError, insc.submit)


# ── Mudanças de turma ─────────────────────────────────────────────────────────

class TestMovimentos(BaseCatequese):
    def test_troca_de_turma(self):
        c = catecumeno("_Teste Troca")
        origem = turma(FASE_A, [c])
        destino = turma(FASE_B)

        frappe.get_doc({"doctype": "Troca de Turma", "catecumeno": c.name, "nova_turma": destino.name}).insert().submit()

        self.assertNotIn(c.name, nomes_na_turma(origem.name))
        self.assertIn(c.name, nomes_na_turma(destino.name))
        self.assertEqual(frappe.db.get_value("Catecumeno", c.name, ["turma", "fase"]), (destino.name, FASE_B))

    def test_troca_leva_os_dados_da_linha(self):
        c = catecumeno("_Teste Troca Dados")
        origem = turma(FASE_A, [c])
        destino = turma(FASE_B)
        campos = {"renovacao": "Sim", "valor_renovacao": 500.0,"data_renovacao": "2026-02-10",
                  "observacoes": "Nota do catequista", "pre_avaliacao": "Transita", "nr_de_faltas": 3,
                  "ficha_de_catecumeno": 1, "padrinhos": "João e Maria", "contacto_padrinhos": "840000000"}
        frappe.db.set_value("Turma Catecumenos", {"parent": origem.name, "catecumeno": c.name}, campos)

        frappe.get_doc({"doctype": "Troca de Turma", "catecumeno": c.name, "nova_turma": destino.name}).insert().submit()

        linha = frappe.db.get_value("Turma Catecumenos", {"parent": destino.name, "catecumeno": c.name},
                                    list(campos) + ["estado", "turma", "fase"], as_dict=True)
        for campo, valor in campos.items():
            self.assertEqual(str(linha[campo]), str(valor), campo)
        self.assertEqual((linha.estado, linha.turma, linha.fase), ("Activo", destino.name, FASE_B))

    def test_troca_sem_turma_actual_falha(self):
        c = catecumeno("_Teste Troca Sem Turma")
        destino = turma(FASE_B)
        troca = frappe.get_doc({"doctype": "Troca de Turma", "catecumeno": c.name, "nova_turma": destino.name}).insert()
        self.assertRaises(frappe.ValidationError, troca.submit)

    def test_mover_em_massa(self):
        from portal.catequese.turma import mover_catecumenos_em_massa

        cs = [catecumeno(f"_Teste Massa {i}") for i in range(3)]
        origem = turma(FASE_A, cs)
        destino = turma(FASE_B)

        r = mover_catecumenos_em_massa(json.dumps([c.name for c in cs[:2]]), origem.name, destino.name)

        self.assertEqual(r["total"], 2)
        self.assertEqual(nomes_na_turma(origem.name), {cs[2].name})
        self.assertEqual(nomes_na_turma(destino.name), {cs[0].name, cs[1].name})
        self.assertEqual(frappe.db.get_value("Catecumeno", cs[0].name, "turma"), destino.name)

    def test_mover_para_a_mesma_turma_falha(self):
        from portal.catequese.turma import mover_catecumenos_em_massa

        c = catecumeno("_Teste Massa Mesma")
        t = turma(FASE_A, [c])
        self.assertRaises(frappe.ValidationError, mover_catecumenos_em_massa, json.dumps([c.name]), t.name, t.name)

    def test_transferencia_para_outra_paroquia(self):
        c = catecumeno("_Teste Transferido")
        t = turma(FASE_A, [c])

        frappe.get_doc({
            "doctype": "Transferencia de Catecumeno", "catecumeno": c.name, "turma": t.name,
            "nova_paroquia": "Paróquia X",
        }).insert().submit()

        self.assertNotIn(c.name, nomes_na_turma(t.name))
        self.assertEqual(frappe.db.get_value("Catecumeno", c.name, "status"), "Transferido")

    def transferir(self, c, t):
        return frappe.get_doc({
            "doctype": "Transferencia de Catecumeno", "catecumeno": c.name, "turma": t.name,
            "nova_paroquia": "Paróquia X",
        }).insert().submit()

    def test_cancelar_transferencia_devolve_a_turma(self):
        c = catecumeno("_Teste Transf Engano")
        t = turma(FASE_A, [c])
        tr = self.transferir(c, t)

        tr.cancel()

        self.assertIn(c.name, nomes_na_turma(t.name))
        self.assertEqual(frappe.db.get_value("Catecumeno", c.name, ["status", "turma"]), ("Activo", t.name))
        from portal.catequese.catecumeno_historico_api import get_historico_catecumeno
        tipos = {e["tipo"] for e in get_historico_catecumeno(c.name)["eventos"]}
        self.assertIn("regresso", tipos)
        self.assertNotIn("transferencia", tipos)

    def test_cancelar_transferencia_com_turma_encerrada_fica_pendente(self):
        c = catecumeno("_Teste Transf Turma Fechada")
        t = turma(FASE_A, [c])
        tr = self.transferir(c, t)
        frappe.db.set_value("Turma", t.name, "status", "Inactivo")

        tr.cancel()

        status, turma_actual = frappe.db.get_value("Catecumeno", c.name, ["status", "turma"])
        self.assertEqual(status, "Pendente")
        self.assertFalse(turma_actual)

    def test_cancelar_transferencia_depois_de_readmitido_nao_mexe(self):
        from portal.catequese.catecumeno_reactivar import reactivar_catecumeno

        c = catecumeno("_Teste Transf Ja Readmitido")
        t = turma(FASE_A, [c])
        tr = self.transferir(c, t)
        nova = turma(FASE_B)
        self.assertTrue(reactivar_catecumeno(c.name, FASE_B, nova.name)["success"])

        tr.cancel()

        self.assertEqual(frappe.db.get_value("Catecumeno", c.name, "turma"), nova.name)
        self.assertNotIn(c.name, nomes_na_turma(t.name))

    def test_readmitir_transferido(self):
        from portal.catequese.catecumeno_reactivar import reactivar_catecumeno

        c = catecumeno("_Teste Readmitido")
        t = turma(FASE_A, [c])
        self.transferir(c, t)
        nova = turma(FASE_B)

        r = reactivar_catecumeno(c.name, FASE_B, nova.name, "Voltou de Paróquia X")

        self.assertTrue(r["success"], r)
        self.assertIn(c.name, nomes_na_turma(nova.name))
        self.assertEqual(frappe.db.get_value("Catecumeno", c.name, ["status", "turma", "fase"]),
                         ("Activo", nova.name, FASE_B))
        from portal.catequese.catecumeno_historico_api import get_historico_catecumeno
        titulos = [e["titulo"] for e in get_historico_catecumeno(c.name)["eventos"]]
        self.assertIn("Readmitido", titulos)

    def test_historico_por_ano(self):
        from portal.catequese.catecumeno_historico_api import get_historico_catecumeno

        c = catecumeno("_Teste Historico", baptismo=1, data_do_baptismo=f"{ANO}-08-30")
        antiga, nova = turma(FASE_A, [c]), turma(FASE_B)
        frappe.get_doc({"doctype": "Troca de Turma", "catecumeno": c.name, "turma_actual": antiga.name,
                        "nova_turma": nova.name, "data_da_troca": f"{ANO}-03-26", "motivo": "Faltas"}).insert().submit()
        ano("2090")
        passada = turma(FASE_A, [c], ano_nome="2090", status="Inactivo")
        frappe.db.set_value("Turma Catecumenos", {"parent": passada.name, "catecumeno": c.name},
                            {"pre_avaliacao": "Permanece", "motivo_permanencia": "Muitas faltas"})
        frappe.db.set_value("Catecumeno", c.name, {"turma": nova.name, "fase": FASE_B})
        frappe.get_doc({"doctype": "Preparacao do Sacramento", "sacramento": "Eucaristia", "ano_lectivo": ANO,
                        "candidatos_sacramento_table": [{"catecumeno": c.name, "situacao": "Não vai receber",
                                                         "motivo_nao_recebe": "Faltas"}]}).insert()

        h = get_historico_catecumeno(c.name)
        self.assertEqual([a["ano"] for a in h["anos"]], [ANO, "2090"])
        a, antes = h["anos"]
        self.assertEqual(a["turmas"], [])   # a turma actual está no resumo, não no histórico
        self.assertEqual([(t["turma"], t["pauta"], t["motivo"]) for t in antes["turmas"]],
                         [(passada.name, "Permanece", "Muitas faltas")])
        # mais recente primeiro; sem data no fim
        self.assertEqual([e["tipo"] for e in a["eventos"]], ["sacramento", "troca", "nao_recebeu"])
        self.assertEqual(a["eventos"][1]["detalhe"], f"{antiga.name} → {nova.name}")

    def test_readmitir_activo_e_recusado(self):
        from portal.catequese.catecumeno_reactivar import reactivar_catecumeno

        c = catecumeno("_Teste Readmitir Activo")
        t = turma(FASE_A)
        self.assertFalse(reactivar_catecumeno(c.name, FASE_A, t.name)["success"])


# ── Catecúmeno: sincronização com a turma ─────────────────────────────────────

class TestSincronizacao(BaseCatequese):
    def test_alterar_catecumeno_actualiza_linha_da_turma(self):
        c = catecumeno("_Teste Sync")
        t = turma(FASE_A, [c])

        c.reload()
        c.encarregado = "Novo Encarregado"
        c.contacto = "870000000"
        c.save()

        linha = frappe.db.get_value(
            "Turma Catecumenos", {"parent": t.name, "catecumeno": c.name}, ["encarregado", "contacto"]
        )
        self.assertEqual(linha, ("Novo Encarregado", "870000000"))

    def linha(self, turma_nome, cat_nome, campos):
        return frappe.db.get_value("Turma Catecumenos", {"parent": turma_nome, "catecumeno": cat_nome}, campos)

    def test_sexo_tambem_sincroniza(self):
        c = catecumeno("_Teste Sync Sexo", sexo="Feminino")
        t = turma(FASE_A, [c])
        c.reload()
        c.sexo = "Masculino"
        c.save()
        self.assertEqual(self.linha(t.name, c.name, "sexo"), "Masculino")

    def test_editar_linha_na_turma_actualiza_catecumeno_e_candidatura(self):
        c = catecumeno("_Teste Sync Turma Edita")
        t = turma(FASE_A, [c])
        prep = frappe.get_doc({"doctype": "Preparacao do Sacramento", "sacramento": "Crisma",
                               "ano_lectivo": ano("2501"), "candidatos_sacramento_table": [{"catecumeno": c.name}]}).insert()
        t.reload()
        t.lista_catecumenos[0].padrinhos = "Tio Paulo"
        t.lista_catecumenos[0].contacto_padrinhos = "845551234"
        t.save()
        self.assertEqual(frappe.db.get_value("Catecumeno", c.name, ["padrinhos", "contacto_padrinhos"]),
                         ("Tio Paulo", "845551234"))
        self.assertEqual(frappe.db.get_value("Candidatos ao Sacramento Table",
                                             prep.candidatos_sacramento_table[0].name, "padrinhos"), "Tio Paulo")

    def test_turma_antiga_nao_muda_catecumeno(self):
        c = catecumeno("_Teste Sync Turma Antiga", padrinhos="Actual")
        antiga = turma(FASE_A, [c])
        turma(FASE_B, [c])   # passou para outra turma (c.turma = nova)
        antiga.reload()
        antiga.lista_catecumenos[0].padrinhos = "Antigo"
        antiga.save()
        self.assertEqual(frappe.db.get_value("Catecumeno", c.name, "padrinhos"), "Actual")

    def test_linha_nova_junta_sem_apagar(self):
        c = catecumeno("_Teste Sync Linha Nova", encarregado="Mãe", padrinhos=None)
        t = frappe.get_doc({"doctype": "Turma", "ano_lectivo": ANO, "fase": FASE_A, "dia": "Sabado", "status": "Activo"})
        t.append("lista_catecumenos", {"catecumeno": c.name, "encarregado": "", "padrinhos": "Só na linha"})
        t.insert()
        self.assertEqual(self.linha(t.name, c.name, "encarregado"), "Mãe")             # veio do catecúmeno
        self.assertEqual(frappe.db.get_value("Catecumeno", c.name, "padrinhos"), "Só na linha")   # veio da linha

    def test_reconciliar_alinha_o_que_foi_escrito_directamente(self):
        from portal.catequese.sincronizacao import reconciliar_turmas_activas

        c = catecumeno("_Teste Sync Reconciliar", padrinhos=None)
        t = turma(FASE_A, [c])
        frappe.db.set_value("Catecumeno", c.name, "idade", 13)             # ex.: actualização diária da idade
        frappe.db.set_value("Turma Catecumenos", {"parent": t.name, "catecumeno": c.name}, "padrinhos", "Da linha")
        self.assertGreaterEqual(reconciliar_turmas_activas(), 1)
        self.assertEqual(self.linha(t.name, c.name, "idade"), 13)
        self.assertEqual(frappe.db.get_value("Catecumeno", c.name, "padrinhos"), "Da linha")

    def test_preparacao_actualiza_catecumeno_turma_e_outras_preparacoes(self):
        c = catecumeno("_Teste Sync Prep", padrinhos="Antigos")
        t = turma(FASE_A, [c])
        prep = frappe.get_doc({"doctype": "Preparacao do Sacramento", "sacramento": "Eucaristia",
                               "ano_lectivo": ano("2502"), "candidatos_sacramento_table": [{"catecumeno": c.name}]}).insert()
        outra = frappe.get_doc({"doctype": "Preparacao do Sacramento", "sacramento": "Crisma",
                                "ano_lectivo": ano("2502"), "candidatos_sacramento_table": [{"catecumeno": c.name}]}).insert()
        # candidato novo recebe os dados do catecúmeno
        self.assertEqual(prep.candidatos_sacramento_table[0].padrinhos, "Antigos")

        prep.reload()
        prep.candidatos_sacramento_table[0].padrinhos = "Novos Padrinhos"
        prep.candidatos_sacramento_table[0].contacto_encarregado = "861234000"
        prep.save()

        self.assertEqual(frappe.db.get_value("Catecumeno", c.name, ["padrinhos", "contacto"]), ("Novos Padrinhos", "861234000"))
        self.assertEqual(self.linha(t.name, c.name, ["padrinhos", "contacto"]), ("Novos Padrinhos", "861234000"))
        self.assertEqual(frappe.db.get_value("Candidatos ao Sacramento Table",
                                             outra.candidatos_sacramento_table[0].name, "padrinhos"), "Novos Padrinhos")

    def test_preparacao_candidato_novo_junta_sem_apagar(self):
        c = catecumeno("_Teste Sync Prep Novo", encarregado="Pai", padrinhos=None)
        prep = frappe.get_doc({"doctype": "Preparacao do Sacramento", "sacramento": "Eucaristia", "ano_lectivo": ano("2503"),
                               "candidatos_sacramento_table": [{"catecumeno": c.name, "encarregado": "", "padrinhos": "Só no candidato"}]}).insert()
        self.assertEqual(prep.candidatos_sacramento_table[0].encarregado, "Pai")
        self.assertEqual(frappe.db.get_value("Catecumeno", c.name, "padrinhos"), "Só no candidato")

    def test_portal_catequista_sincroniza_e_protege_linhas(self):
        from portal.api import atualizar_catecumeno

        cat = frappe.get_doc({"doctype": "Catequista", "nome_completo": "_Teste Catequista Sync"}).insert()
        user = frappe.db.get_value("Catequista", cat.name, "user")
        if not user:
            self.skipTest("Catequista sem utilizador criado automaticamente")
        c = catecumeno("_Teste Sync Portal")
        outro = catecumeno("_Teste Sync Portal Outro")
        t = turma(FASE_A, [c], catequista=cat.name)
        t_outra = turma(FASE_B, [outro])
        linha = frappe.db.get_value("Turma Catecumenos", {"parent": t.name, "catecumeno": c.name}, "name")
        linha_outra = frappe.db.get_value("Turma Catecumenos", {"parent": t_outra.name, "catecumeno": outro.name}, "name")

        frappe.local._portal_field_config = [
            {"fieldname": "encarregado", "source": "catecumeno", "editable": True},
            {"fieldname": "padrinhos", "source": "turma_catecumenos", "editable": True},
            {"fieldname": "total_faltas", "source": "turma_catecumenos", "editable": True},
        ]
        try:
            frappe.set_user(user)
            frappe.local.form_dict = frappe._dict(encarregado="Avó Rosa", padrinhos="Padrinho Portal", total_faltas="3")
            atualizar_catecumeno(c.name, linha)
            # linha de outra turma: recusado
            self.assertRaises(frappe.PermissionError, atualizar_catecumeno, c.name, linha_outra)
        finally:
            frappe.set_user("Administrator")
            frappe.local._portal_field_config = None
            frappe.local.form_dict = frappe._dict()

        self.assertEqual(frappe.db.get_value("Catecumeno", c.name, ["encarregado", "padrinhos"]),
                         ("Avó Rosa", "Padrinho Portal"))
        self.assertEqual(self.linha(t.name, c.name, ["encarregado", "padrinhos", "nr_de_faltas"]),
                         ("Avó Rosa", "Padrinho Portal", 3))


# ── Sacramentos ───────────────────────────────────────────────────────────────

class TestSacramentos(BaseCatequese):
    def preparacao(self, sac, linhas, ano_nome=ANO):
        doc = frappe.get_doc({
            "doctype": "Preparacao do Sacramento", "sacramento": sac,
            "ano_lectivo": ano_nome, "data_do_sacramento": f"{ano_nome}-06-07",
        })
        for linha in linhas:
            doc.append("candidatos_sacramento_table", linha)
        return doc.insert()

    def test_eucaristia(self):
        cs = [catecumeno(f"_Teste Euc {i}") for i in range(2)]
        self.preparacao("Eucaristia", [{"catecumeno": c.name} for c in cs]).submit()
        for c in cs:
            self.assertEqual(
                frappe.db.get_value("Catecumeno", c.name, ["eucaristia", "data_da_eucaristia"]),
                (1, frappe.utils.getdate(f"{ANO}-06-07")),
            )

    def test_crisma_finaliza_e_cria_fiel(self):
        c = catecumeno("_Teste Crisma")
        turma(FASE_A, [c])
        self.preparacao("Crisma", [{"catecumeno": c.name}]).submit()

        c.reload()
        self.assertEqual((c.status, c.crisma, c.baptismo, c.eucaristia), ("Crismado", 1, 1, 1))
        self.assertFalse(c.turma)
        self.assertTrue(frappe.db.exists("Fiel", {"nome_completo": c.name}))
        self.assertTrue(frappe.db.exists("Livro de Crisma", {"catecumeno": c.name, "origem": "Catequese"}))

    def test_baptismo_cria_turma_seguinte_e_livro(self):
        baptizar = catecumeno("_Teste Bap Candidato", baptismo=0)
        ja_baptizado = catecumeno("_Teste Bap Ja Baptizado", baptismo=1)
        antiga = turma(FASE_A, [baptizar, ja_baptizado], catequista=None)

        self.preparacao("Baptismo", [{
            "catecumeno": baptizar.name, "turma": antiga.name,
            "encarregado": "Pai", "contacto_encarregado": "861111111",
            "padrinhos": "Padrinho Teste", "sacerdote": "Pe. Teste",
        }]).submit()

        nova = frappe.db.get_value("Catecumeno", baptizar.name, "turma")
        self.assertNotEqual(nova, antiga.name)
        self.assertEqual(frappe.db.get_value("Turma", nova, "fase"), FASE_APOS_BAPTISMO)
        self.assertEqual(nomes_na_turma(nova), {baptizar.name, ja_baptizado.name})
        self.assertEqual(frappe.db.get_value("Turma", antiga.name, "status"), "Inactivo")
        self.assertTrue(frappe.db.exists("Livro de Baptismo", {"catecumeno": baptizar.name, "origem": "Catequese"}))
        self.assertEqual(frappe.db.get_value("Catecumeno", baptizar.name, "baptismo"), 1)


class TestLivrosSacramentais(BaseCatequese):
    """Livros de Baptismo, 1ª Comunhão e Crisma: registos de catecúmenos e extraordinários."""

    def test_baptismo_extraordinario_sem_catecumeno(self):
        bebe = frappe.get_doc({
            "doctype": "Livro de Baptismo", "nome_completo": "_Teste Bebe", "origem": "Extraordinário",
            "tipo_extraordinario": "Bebé", "data_do_baptismo": f"{ANO}-05-03", "comunidade": "Assunção",
        }).insert()
        self.assertTrue(bebe.name.startswith("BAP-"))
        self.assertEqual(bebe.ano, ANO)
        # o mesmo nome pode repetir-se (não é catecúmeno)
        frappe.get_doc({"doctype": "Livro de Baptismo", "nome_completo": "_Teste Bebe",
                        "origem": "Extraordinário", "tipo_extraordinario": "Casamento"}).insert()

    def test_extraordinario_exige_tipo_e_outra_paroquia_exige_nome(self):
        self.assertRaises(frappe.ValidationError, frappe.get_doc({
            "doctype": "Livro de Crisma", "nome_completo": "_Teste Sem Tipo", "origem": "Extraordinário"}).insert)
        self.assertRaises(frappe.ValidationError, frappe.get_doc({
            "doctype": "Livro de Crisma", "nome_completo": "_Teste Sem Paroquia", "origem": "Outra paróquia"}).insert)

    def test_registo_manual_marca_e_apagar_desmarca(self):
        c = catecumeno("_Teste Livro Comunhao", baptismo=0, eucaristia=0)
        reg = frappe.get_doc({"doctype": "Livro de Primeira Comunhao", "catecumeno": c.name,
                              "data_da_comunhao": f"{ANO}-08-15"}).insert()
        self.assertEqual(reg.nome_completo, c.nome_completo)
        self.assertEqual(reg.origem, "Catequese")
        c.reload()
        self.assertEqual((c.eucaristia, c.baptismo, str(c.data_da_eucaristia)), (1, 1, f"{ANO}-08-15"))
        reg.delete()
        self.assertEqual(frappe.db.get_value("Catecumeno", c.name, ["eucaristia", "data_da_eucaristia"]), (0, None))

    def test_um_registo_por_catecumeno(self):
        c = catecumeno("_Teste Livro Duplicado")
        frappe.get_doc({"doctype": "Livro de Crisma", "catecumeno": c.name}).insert()
        self.assertRaises(frappe.ValidationError, frappe.get_doc({
            "doctype": "Livro de Crisma", "catecumeno": c.name}).insert)


    def test_preparacao_extraordinaria_casamento(self):
        from portal.catequese.preparacao import acrescentar_pessoas, listar_candidatos

        c = catecumeno("_Teste Extra Catecumeno", baptismo=0)
        t = turma(FASE_A, [c])
        prep = frappe.get_doc({
            "doctype": "Preparacao do Sacramento", "sacramento": "Baptismo", "tipo": "Extraordinário",
            "tipo_extraordinario": "Casamento", "ano_lectivo": ANO, "data_do_sacramento": f"{ANO}-12-12",
            "candidatos_sacramento_table": [{"catecumeno": c.name}],
        }).insert()
        self.assertTrue(prep.name.startswith(f"Baptismo-Casamento-{ANO[-2:]}-"))
        self.assertRaises(frappe.ValidationError, listar_candidatos, prep.name)

        r = acrescentar_pessoas(prep.name, "_Teste Noivo A\n_Teste Noiva B\n_teste noivo a\n")
        self.assertEqual(r["adicionados"], 2)
        prep.reload()
        noiva = next(x for x in prep.candidatos_sacramento_table if x.nome_completo == "_Teste Noiva B")
        noiva.situacao, noiva.motivo_nao_recebe = "Não vai receber", "Documentos"
        prep.save()
        prep.submit()

        self.assertTrue(frappe.db.exists("Livro de Baptismo", {
            "nome_completo": "_Teste Noivo A", "catecumeno": ["is", "not set"], "origem": "Extraordinário",
            "tipo_extraordinario": "Casamento", "preparacao": prep.name}))
        self.assertFalse(frappe.db.exists("Livro de Baptismo", {"nome_completo": "_Teste Noiva B"}))
        # o catecúmeno fica baptizado mas não muda de turma nem de fase
        self.assertEqual(frappe.db.get_value("Catecumeno", c.name, ["baptismo", "turma"]), (1, t.name))
        self.assertTrue(frappe.db.exists("Livro de Baptismo", {"catecumeno": c.name, "origem": "Extraordinário"}))

    def test_extraordinaria_exige_nome_e_tipo(self):
        base = {"doctype": "Preparacao do Sacramento", "sacramento": "Baptismo", "tipo": "Extraordinário",
                "ano_lectivo": ANO}
        self.assertRaises(frappe.ValidationError, frappe.get_doc(dict(base)).insert)
        self.assertRaises(frappe.ValidationError, frappe.get_doc(dict(
            base, tipo_extraordinario="Bebé", candidatos_sacramento_table=[{"encarregado": "Sem nome"}])).insert)


class TestSituacaoSacramento(BaseCatequese):
    """Quem "Não vai receber" fica na lista com o motivo, mas não recebe nem aparece no link."""
    # O nome da preparação é {sacramento}-{ano}: um ano de teste por teste
    _ano = 2200

    def preparacao(self, sac, linhas):
        TestSituacaoSacramento._ano += 1
        a = str(TestSituacaoSacramento._ano)
        return frappe.get_doc({
            "doctype": "Preparacao do Sacramento", "sacramento": sac,
            "ano_lectivo": ano(a), "data_do_sacramento": f"{a}-06-07",
            "candidatos_sacramento_table": linhas,
        }).insert()

    def test_motivo_obrigatorio(self):
        c = catecumeno("_Teste Sit Sem Motivo")
        self.assertRaises(frappe.ValidationError, self.preparacao, "Eucaristia",
                          [{"catecumeno": c.name, "situacao": "Não vai receber"}])

    def test_so_quem_vai_receber_recebe(self):
        sim = catecumeno("_Teste Sit Sim")
        nao = catecumeno("_Teste Sit Nao")
        prep = self.preparacao("Eucaristia", [
            {"catecumeno": sim.name},
            {"catecumeno": nao.name, "situacao": "Não vai receber", "motivo_nao_recebe": "Faltas"},
        ])
        self.assertEqual(prep.candidatos_sacramento_table[0].situacao, "Vai receber")
        prep.submit()
        self.assertEqual(frappe.db.get_value("Catecumeno", sim.name, "eucaristia"), 1)
        self.assertEqual(frappe.db.get_value("Catecumeno", nao.name, "eucaristia"), 0)
        self.assertTrue(frappe.db.exists("Livro de Primeira Comunhao", {"catecumeno": sim.name, "preparacao": prep.name}))
        self.assertFalse(frappe.db.exists("Livro de Primeira Comunhao", {"catecumeno": nao.name}))
        self.assertEqual(len(frappe.get_doc("Preparacao do Sacramento", prep.name).candidatos_sacramento_table), 2)

    def test_baptismo_quem_nao_recebe_fica_na_turma(self):
        sim = catecumeno("_Teste Sit Bap Sim", baptismo=0)
        nao = catecumeno("_Teste Sit Bap Nao", baptismo=0)
        antiga = turma(FASE_A, [sim, nao], catequista=None)
        self.preparacao("Baptismo", [
            {"catecumeno": sim.name, "turma": antiga.name},
            {"catecumeno": nao.name, "turma": antiga.name,
             "situacao": "Não vai receber", "motivo_nao_recebe": "Comportamento"},
        ]).submit()
        self.assertEqual(nomes_na_turma(antiga.name), {nao.name})
        self.assertEqual(frappe.db.get_value("Turma", antiga.name, "status"), "Activo")
        self.assertEqual(frappe.db.get_value("Catecumeno", nao.name, ["turma", "baptismo"]), (antiga.name, 0))
        self.assertFalse(frappe.db.exists("Livro de Baptismo", {"catecumeno": nao.name}))

    def test_link_nao_mostra_nem_edita_quem_nao_recebe(self):
        from portal.api import atualizar_candidato_sacramento, get_preparacao_sacramento

        sim = catecumeno("_Teste Sit Link Sim")
        nao = catecumeno("_Teste Sit Link Nao")
        prep = self.preparacao("Eucaristia", [
            {"catecumeno": sim.name},
            {"catecumeno": nao.name, "situacao": "Não vai receber", "motivo_nao_recebe": "Documentos"},
        ])
        linha_nao = prep.candidatos_sacramento_table[1].name
        token = prep.gerar_link_encarregados(dias=1, permite_editar=1).split("t=")[1]
        try:
            frappe.set_user("Guest")
            dados = get_preparacao_sacramento(prep.name, token)
            self.assertEqual([c.catecumeno for c in dados["candidatos"]], [sim.name])
            self.assertRaises(frappe.ValidationError, atualizar_candidato_sacramento,
                              prep.name, linha_nao, encarregado="X", t=token)
        finally:
            frappe.set_user("Administrator")

    def test_pagina_sacramentos(self):
        from portal.catequese.page.painel_sacramentos.painel_sacramentos import get_dados

        fase("_Teste Fase Comunhao", ordem=50, fase_de_sacramento=1, sacramento="Eucaristia")
        fase("_Teste Fase Depois Comunhao", ordem=51)
        falhou = catecumeno("_Teste Sit Pag Falhou")
        esquecido = catecumeno("_Teste Sit Pag Esquecido", fase="_Teste Fase Depois Comunhao")
        self.preparacao("Eucaristia", [
            {"catecumeno": falhou.name, "situacao": "Não vai receber", "motivo_nao_recebe": "Repete a fase"},
        ]).submit()

        def comunhao():
            return next(s for s in get_dados()["sacramentos"] if s["sacramento"] == "Eucaristia")

        s = comunhao()
        pend = {r.catecumeno: r for r in s["pendentes"]}
        self.assertEqual(pend[falhou.name].motivo, "Repete a fase")
        self.assertIn(esquecido.name, {r.catecumeno for r in s["sem_motivo"]})
        self.assertIn("_Teste Fase Comunhao", s["fases"])

        # 2ª oportunidade: recebeu depois → passa para "Já receberam depois"
        frappe.db.set_value("Catecumeno", falhou.name, "eucaristia", 1)
        s = comunhao()
        self.assertNotIn(falhou.name, {r.catecumeno for r in s["pendentes"]})
        self.assertIn(falhou.name, {r.catecumeno for r in s["resolvidos"]})

    def test_fora_da_preparacao(self):
        from portal.catequese.page.painel_sacramentos.painel_sacramentos import _fora_da_preparacao

        fase("_Teste Fase Comunhao", ordem=50, fase_de_sacramento=1, sacramento="Eucaristia")
        listado = catecumeno("_Teste Sit Fora Listado", fase="_Teste Fase Comunhao")
        fora = catecumeno("_Teste Sit Fora Nao Listado", fase="_Teste Fase Comunhao")
        ja_tem = catecumeno("_Teste Sit Fora Ja Tem", fase="_Teste Fase Comunhao", eucaristia=1)
        prep = self.preparacao("Eucaristia", [{"catecumeno": listado.name}])

        nomes = {r.catecumeno for r in _fora_da_preparacao(
            "Eucaristia", "eucaristia", ["_Teste Fase Comunhao"], prep.ano_lectivo, [prep.name])}
        self.assertIn(fora.name, nomes)
        self.assertNotIn(listado.name, nomes)
        self.assertNotIn(ja_tem.name, nomes)
        # sem nenhuma preparação no ano, a lista fica vazia (não faz sentido antes de haver uma)
        self.assertEqual(_fora_da_preparacao("Eucaristia", "eucaristia", ["_Teste Fase Comunhao"], prep.ano_lectivo, []), [])

    def test_arquivar_e_reabrir(self):
        from portal.catequese.page.painel_sacramentos.painel_sacramentos import arquivar, get_dados, reabrir

        falhou = catecumeno("_Teste Sit Arquivar")
        prep = self.preparacao("Crisma", [
            {"catecumeno": falhou.name, "situacao": "Não vai receber", "motivo_nao_recebe": "Comportamento"},
        ])
        prep.submit()

        def crisma():
            return next(s for s in get_dados()["sacramentos"] if s["sacramento"] == "Crisma")

        self.assertIn(falhou.name, {r.catecumeno for r in crisma()["pendentes"]})
        arquivar([falhou.name], "Crisma", "Sem 2ª oportunidade", nota="Decisão do pároco", preparacoes=[prep.name])

        s = crisma()
        self.assertNotIn(falhou.name, {r.catecumeno for r in s["pendentes"]})
        registo = next(r for r in s["arquivados"] if r.catecumeno == falhou.name)
        self.assertEqual((registo.motivo, registo.decisao, registo.ano_lectivo, registo.preparacao),
                         ("Comportamento", "Sem 2ª oportunidade", prep.ano_lectivo, prep.name))

        # arquivar outra vez actualiza o mesmo registo (um por catecúmeno, sacramento e ano)
        arquivar([falhou.name], "Crisma", "Inactivo / desistiu", preparacoes=[prep.name])
        self.assertEqual(frappe.db.count("Sacramento Nao Recebido", {"catecumeno": falhou.name, "sacramento": "Crisma"}), 1)

        reabrir(registo.name)
        self.assertIn(falhou.name, {r.catecumeno for r in crisma()["pendentes"]})


class TestSegundaOportunidade(BaseCatequese):
    """Da página Sacramentos: escolher quem tem 2ª oportunidade e pô-los numa preparação."""
    _ano = 2700

    def novo_ano(self):
        TestSegundaOportunidade._ano += 1
        return ano(str(TestSegundaOportunidade._ano))

    def test_segunda_preparacao_no_mesmo_ano_tem_sufixo(self):
        a = self.novo_ano()
        p1 = frappe.get_doc({"doctype": "Preparacao do Sacramento", "sacramento": "Eucaristia", "ano_lectivo": a}).insert()
        p2 = frappe.get_doc({"doctype": "Preparacao do Sacramento", "sacramento": "Eucaristia", "ano_lectivo": a}).insert()
        import re
        m1, m2 = (re.fullmatch(rf"Eucaristia-{a[-2:]}-(\d{{2,}})", p.name) for p in (p1, p2))
        self.assertTrue(m1 and m2, (p1.name, p2.name))
        self.assertEqual(int(m2.group(1)), int(m1.group(1)) + 1)

    def test_baptismo_em_nova_preparacao_com_turma_de_destino(self):
        from portal.catequese.page.painel_sacramentos.painel_sacramentos import get_dados, segunda_oportunidade

        a = self.novo_ano()
        falhou = catecumeno("_Teste 2op Falhou", baptismo=0)
        antiga = turma(FASE_A, [falhou], ano_nome=a)
        destino = turma(FASE_APOS_BAPTISMO, [], ano_nome=a)
        principal = frappe.get_doc({
            "doctype": "Preparacao do Sacramento", "sacramento": "Baptismo", "ano_lectivo": a,
            "data_do_sacramento": f"{a}-06-07",
            "candidatos_sacramento_table": [{"catecumeno": falhou.name, "turma": antiga.name,
                                             "situacao": "Não vai receber", "motivo_nao_recebe": "Faltas"}],
        }).insert()
        principal.submit()

        r = segunda_oportunidade([falhou.name], "Baptismo", ano=a, data=f"{a}-09-20",
                                 turma_destino=destino.name, falhou_em=[principal.name])
        nova = frappe.get_doc("Preparacao do Sacramento", r["preparacao"])
        self.assertTrue(nova.name.startswith(f"Baptismo-{a[-2:]}-") and nova.name != principal.name)
        self.assertEqual((nova.tipo, r["adicionados"]), ("2ª oportunidade", 1))
        self.assertIn(principal.name, nova.candidatos_sacramento_table[0].obs)

        bap = next(x for x in get_dados()["sacramentos"] if x["sacramento"] == "Baptismo")
        linha = next((x for x in bap["pendentes"] if x.catecumeno == falhou.name), None)
        if linha:   # (só aparece se o ano for o actual; quando aparece, está marcado como agendado)
            self.assertEqual(linha.agendado, nova.name)

        nova.submit()
        self.assertEqual(frappe.db.get_value("Catecumeno", falhou.name, ["baptismo", "turma"]), (1, destino.name))
        self.assertEqual(str(frappe.db.get_value("Catecumeno", falhou.name, "data_do_baptismo")), f"{a}-09-20")
        self.assertNotIn(falhou.name, nomes_na_turma(antiga.name))
        self.assertIn(falhou.name, nomes_na_turma(destino.name))
        self.assertTrue(frappe.db.exists("Livro de Baptismo", {"catecumeno": falhou.name, "origem": "2ª oportunidade"}))

    def test_baptismo_sem_destino_fica_na_turma(self):
        from portal.catequese.page.painel_sacramentos.painel_sacramentos import segunda_oportunidade

        a = self.novo_ano()
        c = catecumeno("_Teste 2op Sem Destino", baptismo=0)
        t = turma(FASE_A, [c], ano_nome=a)
        r = segunda_oportunidade([c.name], "Baptismo", ano=a, data=f"{a}-09-20")
        frappe.get_doc("Preparacao do Sacramento", r["preparacao"]).submit()
        self.assertEqual(frappe.db.get_value("Catecumeno", c.name, ["baptismo", "turma"]), (1, t.name))

    def test_juntar_a_rascunho_repoe_e_acrescenta(self):
        from portal.catequese.page.painel_sacramentos.painel_sacramentos import segunda_oportunidade

        a = self.novo_ano()
        ja = catecumeno("_Teste 2op Ja Na Lista")
        fora = catecumeno("_Teste 2op Fora")
        rasc = frappe.get_doc({
            "doctype": "Preparacao do Sacramento", "sacramento": "Crisma", "ano_lectivo": a,
            "candidatos_sacramento_table": [{"catecumeno": ja.name, "situacao": "Não vai receber", "motivo_nao_recebe": "Documentos"}],
        }).insert()
        r = segunda_oportunidade([ja.name, fora.name], "Crisma", preparacao=rasc.name)
        self.assertEqual((r["preparacao"], r["adicionados"], r["repostos"]), (rasc.name, 1, 1))
        rasc.reload()
        self.assertEqual({x.catecumeno: x.situacao for x in rasc.candidatos_sacramento_table},
                         {ja.name: "Vai receber", fora.name: "Vai receber"})
        # preparação de outro sacramento ou já submetida: recusado
        self.assertRaises(frappe.ValidationError, segunda_oportunidade, [fora.name], "Eucaristia", preparacao=rasc.name)


class TestAcrescentarNaoRecebeu(BaseCatequese):
    def test_acrescentar_arquivar_e_ja_tem(self):
        from portal.catequese.page.painel_sacramentos.painel_sacramentos import adicionar, arquivar, get_dados

        c = catecumeno("_Teste Acrescentado")
        # a preparação dá o ano (sem ela usa-se o ano actual das Settings, que o site de teste pode não ter)
        prep = frappe.get_doc({"doctype": "Preparacao do Sacramento", "sacramento": "Crisma",
                               "ano_lectivo": ano("2801")}).insert()
        nome = adicionar(c.name, "Crisma", motivo="Faltas", nota="Apagado da lista por engano", preparacao=prep.name)

        def crisma():
            return next(x for x in get_dados()["sacramentos"] if x["sacramento"] == "Crisma")

        linha = next(r for r in crisma()["pendentes"] if r.catecumeno == c.name)
        self.assertEqual((linha.motivo, linha.manual, linha.registo), ("Faltas", 1, nome))

        # arquivar usa o mesmo registo (mantém o motivo) e sai de "Não receberam"
        arquivar([c.name], "Crisma", "Sem 2ª oportunidade")
        self.assertEqual(frappe.db.count("Sacramento Nao Recebido", {"catecumeno": c.name, "sacramento": "Crisma"}), 1)
        self.assertEqual(frappe.db.get_value("Sacramento Nao Recebido", nome, ["decisao", "motivo"]),
                         ("Sem 2ª oportunidade", "Faltas"))
        self.assertNotIn(c.name, {r.catecumeno for r in crisma()["pendentes"]})

        # quem já tem o sacramento não pode ser acrescentado
        outro = catecumeno("_Teste Acrescentado Ja Tem", crisma=1)
        self.assertRaises(frappe.ValidationError, adicionar, outro.name, "Crisma")


class TestSubmeterPreparacao(BaseCatequese):
    """Correcções na submissão (Baptismo/Eucaristia/Crisma) e no link dos encarregados."""
    _ano = 2400

    def preparacao(self, sac, linhas, data=True):
        TestSubmeterPreparacao._ano += 1
        a = str(TestSubmeterPreparacao._ano)
        return frappe.get_doc({
            "doctype": "Preparacao do Sacramento", "sacramento": sac, "ano_lectivo": ano(a),
            "data_do_sacramento": f"{a}-06-07" if data else None, "candidatos_sacramento_table": linhas,
        }).insert()

    def test_sem_data_nao_submete(self):
        c = catecumeno("_Teste Sub Sem Data")
        prep = self.preparacao("Eucaristia", [{"catecumeno": c.name}], data=False)
        self.assertRaises(frappe.ValidationError, prep.submit)

    def test_data_de_cada_candidato_prevalece(self):
        a = catecumeno("_Teste Sub Data A")
        b = catecumeno("_Teste Sub Data B", baptismo=0)
        prep = self.preparacao("Eucaristia", [{"catecumeno": a.name, "date": "2401-07-12"}, {"catecumeno": b.name}])
        prep.submit()
        self.assertEqual(str(frappe.db.get_value("Catecumeno", a.name, "data_da_eucaristia")), "2401-07-12")
        self.assertEqual(frappe.db.get_value("Catecumeno", b.name, "data_da_eucaristia"), frappe.utils.getdate(prep.data_do_sacramento))
        # quem comunga fica baptizado
        self.assertEqual(frappe.db.get_value("Catecumeno", b.name, "baptismo"), 1)

    def test_baptismo_sem_turma_e_livro_ja_existente(self):
        sem_turma = catecumeno("_Teste Sub Bap Sem Turma", baptismo=0, comunidade="Santa Ana")
        com_livro = catecumeno("_Teste Sub Bap Com Livro", baptismo=0)
        frappe.get_doc({"doctype": "Livro de Baptismo", "catecumeno": com_livro.name, "livro": "3"}).insert()

        self.preparacao("Baptismo", [{"catecumeno": sem_turma.name, "comunidade": "Santa Ana"},
                                     {"catecumeno": com_livro.name}]).submit()

        self.assertEqual(frappe.db.get_value("Catecumeno", sem_turma.name, ["baptismo", "fase"]), (1, FASE_APOS_BAPTISMO))
        self.assertEqual(frappe.db.get_value("Livro de Baptismo", {"catecumeno": sem_turma.name}, "comunidade"), "Santa Ana")
        self.assertEqual(frappe.get_all("Livro de Baptismo", {"catecumeno": com_livro.name}, pluck="livro"), ["3"])   # não duplicou nem mudou
        self.assertEqual(frappe.db.get_value("Catecumeno", com_livro.name, "baptismo"), 1)

    def test_baptismo_nao_move_colegas_inactivos(self):
        cand = catecumeno("_Teste Sub Bap Cand", baptismo=0)
        inactivo = catecumeno("_Teste Sub Bap Inactivo", baptismo=1)
        antiga = turma(FASE_A, [cand, inactivo], catequista=None)
        frappe.db.set_value("Catecumeno", inactivo.name, "status", "Inactivo")
        self.preparacao("Baptismo", [{"catecumeno": cand.name, "turma": antiga.name}]).submit()
        self.assertEqual(frappe.db.get_value("Catecumeno", inactivo.name, "turma"), antiga.name)

    def test_crisma_fica_inativo_na_turma(self):
        sim = catecumeno("_Teste Sub Crisma Sim")
        nao = catecumeno("_Teste Sub Crisma Nao")
        t = turma(FASE_A, [sim, nao])
        self.preparacao("Crisma", [
            {"catecumeno": sim.name},
            {"catecumeno": nao.name, "situacao": "Não vai receber", "motivo_nao_recebe": "Faltas"},
        ]).submit()
        estados = {r.catecumeno: r.estado for r in frappe.get_doc("Turma", t.name).lista_catecumenos}
        self.assertEqual(estados, {sim.name: "Inativo", nao.name: "Activo"})
        self.assertEqual(frappe.db.get_value("Turma", t.name, "status"), "Activo")

    def test_link_actualiza_contacto_no_catecumeno(self):
        from portal.api import atualizar_candidato_sacramento

        c = catecumeno("_Teste Sub Link Contacto")
        prep = self.preparacao("Eucaristia", [{"catecumeno": c.name}])
        token = prep.gerar_link_encarregados(dias=1, permite_editar=1).split("t=")[1]
        linha = prep.candidatos_sacramento_table[0].name
        try:
            frappe.set_user("Guest")
            atualizar_candidato_sacramento(prep.name, linha, encarregado="Mãe Nova",
                                           contacto_encarregado="851112233", t=token)
        finally:
            frappe.set_user("Administrator")
        self.assertEqual(frappe.db.get_value("Catecumeno", c.name, ["encarregado", "contacto"]),
                         ("Mãe Nova", "851112233"))


class TestGerirPreparacao(BaseCatequese):
    """API da página Gerir Preparação (portal.catequese.preparacao)."""
    SAC = "_Teste Sacramento"
    FASE = "_Teste Fase Sacramento"
    _ano = 2300

    @classmethod
    def setUpClass(cls):
        super().setUpClass()
        sacramento(cls.SAC)
        fase(cls.FASE, fase_de_sacramento=1, sacramento=cls.SAC)

    def nova(self, linhas=()):
        TestGerirPreparacao._ano += 1
        a = str(TestGerirPreparacao._ano)
        return frappe.get_doc({
            "doctype": "Preparacao do Sacramento", "sacramento": self.SAC, "ano_lectivo": ano(a),
            "data_do_sacramento": f"{a}-06-07",   # sem data a submissão é recusada
            "candidatos_sacramento_table": list(linhas),
        }).insert()

    def test_listar_e_sincronizar(self):
        from portal.catequese import preparacao as api

        a = catecumeno("_Teste GP Listar A")
        b = catecumeno("_Teste GP Listar B")
        turma(self.FASE, [a, b])
        prep = self.nova()
        r = api.listar_candidatos(prep.name)
        self.assertGreaterEqual(r["adicionados"], 2)
        prep.reload()
        nomes = {x.catecumeno for x in prep.candidatos_sacramento_table}
        self.assertTrue({a.name, b.name} <= nomes)

        # a sai; b fica marcado "Não vai receber" e também sai — mas b nunca é removido
        frappe.db.set_value("Catecumeno", a.name, "status", "Inactivo")
        frappe.db.set_value("Catecumeno", b.name, "status", "Inactivo")
        linha_b = next(x.name for x in prep.candidatos_sacramento_table if x.catecumeno == b.name)
        api.marcar_situacao(prep.name, [linha_b], "Não vai receber", motivo="Desistiu")
        r = api.sincronizar(prep.name)
        removidos = {x["catecumeno"] for x in r["removidos"]}
        self.assertIn(a.name, removidos)
        self.assertNotIn(b.name, removidos)
        api.sincronizar(prep.name, aplicar=1)
        nomes = {x.catecumeno for x in frappe.get_doc("Preparacao do Sacramento", prep.name).candidatos_sacramento_table}
        self.assertNotIn(a.name, nomes)
        self.assertIn(b.name, nomes)

    def test_guardar_campos_e_em_massa(self):
        from portal.catequese import preparacao as api

        cs = [catecumeno(f"_Teste GP Guardar {i}") for i in range(2)]
        prep = self.nova([{"catecumeno": c.name} for c in cs])
        linhas = [x.name for x in prep.candidatos_sacramento_table]

        r = api.guardar(prep.name, [linhas[0]], {"ficha": 1, "valor_ofertorio": "250"})
        self.assertEqual((r["linhas"][0]["ficha"], r["linhas"][0]["valor_ofertorio"]), (1, 250))
        api.guardar(prep.name, json.dumps(linhas), json.dumps({"dia": "Sábado"}))
        self.assertEqual({x.dia for x in frappe.get_doc("Preparacao do Sacramento", prep.name).candidatos_sacramento_table},
                         {"Sábado"})

        # campos fora da lista e situação sem motivo são recusados
        self.assertRaises(frappe.ValidationError, api.guardar, prep.name, [linhas[0]], {"catecumeno": "X"})
        self.assertRaises(frappe.ValidationError, api.guardar, prep.name, [linhas[0]], {"situacao": "Não vai receber"})
        self.assertRaises(frappe.ValidationError, api.marcar_situacao, prep.name, [linhas[0]], "Não vai receber")

    def test_submetida_nao_se_edita(self):
        from portal.catequese import preparacao as api

        c = catecumeno("_Teste GP Submeter")
        prep = self.nova([{"catecumeno": c.name}])
        dados = api.get_preparacao(prep.name)
        self.assertTrue(dados["pode_editar"])
        self.assertEqual(len(dados["candidatos"]), 1)

        r = api.submeter(prep.name)
        self.assertEqual(r["recebem"], 1)
        self.assertFalse(api.get_preparacao(prep.name)["pode_editar"])
        linha = dados["candidatos"][0]["name"]
        self.assertRaises(frappe.ValidationError, api.guardar, prep.name, [linha], {"ficha": 1})


# ── Apuramento ────────────────────────────────────────────────────────────────

class TestApuramento(BaseCatequese):
    # O nome do apuramento é APT-{YY}-{fase_actual}: cada teste usa a sua fase
    def apuramento(self, origem, resultados, **campos):
        doc = frappe.get_doc(dict({
            "doctype": "Apuramento de Turmas",
            "ano_lectivo_actual": ANO, "ano_lectivo_seguinte": ANO_SEGUINTE,
            "fase_actual": origem.fase,  # fase_seguinte vem da Fase (fase_seguinte_transita)
            "tamanho_minimo": 2, "tamanho_ideal": 3, "tamanho_maximo": 4,
            "apuramento_turmas": [{"turma": origem.name, "incluir": 1}],
            "apuramento_item": [
                {"catecumeno": nome, "resultado": res, "status": "Activo", "turma_nome": origem.name}
                for nome, res in resultados.items()
            ],
        }, **campos))
        return doc.insert()

    def test_transita_e_permanece(self):
        cs = [catecumeno(f"_Teste Apur {i}") for i in range(3)]
        origem = turma(fase("_Teste Apur Fase 1", fase_seguinte_transita=FASE_B), cs)
        doc = self.apuramento(origem, {cs[0].name: "Transita", cs[1].name: "Transita", cs[2].name: "Permanece"})
        doc.submit()

        self.assertEqual(frappe.db.get_value("Turma", origem.name, "status"), "Inactivo")
        self.assertEqual(len(doc.apuramento_novas_turmas), 2)

        t0 = frappe.db.get_value("Catecumeno", cs[0].name, ["turma", "fase"], as_dict=True)
        t2 = frappe.db.get_value("Catecumeno", cs[2].name, ["turma", "fase"], as_dict=True)
        self.assertEqual(t0.fase, FASE_B)
        self.assertEqual(t2.fase, "_Teste Apur Fase 1")
        self.assertEqual(frappe.db.get_value("Turma", t0.turma, "ano_lectivo"), ANO_SEGUINTE)
        self.assertEqual(nomes_na_turma(t0.turma), {cs[0].name, cs[1].name})

    def test_desistente_fica_inactivo_e_sem_turma_nova(self):
        fica = catecumeno("_Teste Apur Fica")
        sai = catecumeno("_Teste Apur Desistente")
        origem = turma(fase("_Teste Apur Fase Desist", fase_seguinte_transita=FASE_B), [fica, sai])
        self.apuramento(origem, {fica.name: "Transita", sai.name: "Desistente"}).submit()

        self.assertEqual(frappe.db.get_value("Catecumeno", sai.name, "status"), "Inactivo")
        self.assertEqual(frappe.db.get_value("Catecumeno", sai.name, "turma"), origem.name)   # não foi para turma nova
        self.assertEqual(frappe.db.get_value("Turma Catecumenos", {"parent": origem.name, "catecumeno": sai.name}, "estado"), "Inativo")
        self.assertEqual(frappe.db.get_value("Catecumeno", fica.name, "fase"), FASE_B)

    def test_motivo_da_pauta_fica_no_historico(self):
        from portal.catequese.catecumeno_historico_api import get_historico_catecumeno

        fica, sai = catecumeno("_Teste Apur Motivo Fica"), catecumeno("_Teste Apur Motivo Sai")
        origem = turma(fase("_Teste Apur Fase Motivo", fase_seguinte_transita=FASE_B), [fica, sai])
        for nome, valores in ((fica.name, {"pre_avaliacao": "Permanece", "motivo_permanencia": "Muitas faltas"}),
                              (sai.name, {"pre_avaliacao": "Desistente", "motivo_desistencia": "Nunca apareceu"})):
            frappe.db.set_value("Turma Catecumenos", {"parent": origem.name, "catecumeno": nome}, valores)
        self.apuramento(origem, {fica.name: "Permanece", sai.name: "Desistente"}).submit()

        # mesmo que a pauta da turma antiga seja limpa depois, o histórico mantém o motivo
        for nome, pauta, motivo in ((fica.name, "Permanece", "Muitas faltas"), (sai.name, "Desistente", "Nunca apareceu")):
            frappe.db.set_value("Turma Catecumenos", {"parent": origem.name, "catecumeno": nome},
                                {"pre_avaliacao": "", "motivo_permanencia": None, "motivo_desistencia": None})
            e = next(e for e in get_historico_catecumeno(nome)["eventos"] if e["tipo"] == "apuramento")
            self.assertEqual((e["ano"], e["pauta"], e["nota"]), (ANO, pauta, "Motivo: " + motivo))

    def test_sem_resultado_e_recusado(self):
        c = catecumeno("_Teste Apur Sem Resultado")
        origem = turma(fase("_Teste Apur Fase 2", fase_seguinte_transita=FASE_B), [c])
        doc = self.apuramento(origem, {c.name: ""})
        self.assertRaises(frappe.ValidationError, doc.submit)

    def test_ano_seguinte_tem_de_ser_maior(self):
        c = catecumeno("_Teste Apur Ano")
        origem = turma(fase("_Teste Apur Fase 3", fase_seguinte_transita=FASE_B), [c])
        doc = self.apuramento(origem, {c.name: "Transita"}, ano_lectivo_seguinte=ANO)
        self.assertRaises(frappe.ValidationError, doc.submit)

    def test_fase_sem_fase_seguinte_da_erro_claro(self):
        c = catecumeno("_Teste Apur Sem Seguinte")
        origem = turma(fase("_Teste Apur Fase 4"), [c])
        doc = self.apuramento(origem, {c.name: "Transita"})
        with self.assertRaises(frappe.ValidationError) as ctx:
            doc.submit()
        self.assertIn("_Teste Apur Fase 4", str(ctx.exception))

    def test_linhas_novas_ficam_activas(self):
        # antes gravava "status" (campo que não existe na linha) e o estado ficava vazio
        cs = [catecumeno(f"_Teste Apur Estado {i}") for i in range(2)]
        origem = turma(fase("_Teste Apur Fase Estado", fase_seguinte_transita=FASE_B), cs)
        self.apuramento(origem, {cs[0].name: "Transita", cs[1].name: "Permanece"}).submit()
        for c in cs:
            nova = frappe.db.get_value("Catecumeno", c.name, "turma")
            self.assertEqual(
                frappe.db.get_value("Turma Catecumenos", {"parent": nova, "catecumeno": c.name}, "estado"), "Activo")

    def test_manter_estrutura(self):
        a = [catecumeno(f"_Teste Apur ME A{i}") for i in range(2)]
        b = [catecumeno(f"_Teste Apur ME B{i}") for i in range(2)]
        f = fase("_Teste Apur Fase ME", fase_seguinte_transita=FASE_B)
        ta, tb = turma(f, a), turma(f, b)
        doc = self.apuramento(ta, {c.name: "Transita" for c in a + b}, tipo_distribuicao="Manter Estrutura",
                              apuramento_turmas=[{"turma": ta.name, "incluir": 1}, {"turma": tb.name, "incluir": 1}])
        for i in doc.apuramento_item:
            i.turma_nome = ta.name if i.catecumeno in {c.name for c in a} else tb.name
        doc.save()
        doc.submit()
        # uma turma nova por turma de origem, com os mesmos catecúmenos (sem misturar)
        self.assertEqual(len(doc.apuramento_novas_turmas), 2)
        self.assertEqual(frappe.db.get_value("Catecumeno", a[0].name, "turma"),
                         frappe.db.get_value("Catecumeno", a[1].name, "turma"))
        self.assertNotEqual(frappe.db.get_value("Catecumeno", a[0].name, "turma"),
                            frappe.db.get_value("Catecumeno", b[0].name, "turma"))

    def test_repetentes_juntam_se_as_turmas_existentes(self):
        f = fase("_Teste Apur Fase Rep", fase_seguinte_transita=FASE_B)
        existente = turma(f, [catecumeno("_Teste Apur Rep Ja La")], ano_nome=ANO_SEGUINTE)
        rep = catecumeno("_Teste Apur Repetente")
        origem = turma(f, [rep])
        doc = self.apuramento(origem, {rep.name: "Permanece"}, destino_repetentes="Adicionar às Turmas Existentes")
        doc.submit()
        self.assertEqual(frappe.db.get_value("Catecumeno", rep.name, "turma"), existente.name)
        self.assertEqual(nomes_na_turma(existente.name), {"_Teste Apur Rep Ja La", rep.name})
        self.assertEqual(doc.apuramento_novas_turmas[0].incluir, 0)   # não foi criada pelo apuramento

    def test_botao_criar_turmas_submete(self):
        from portal.catequese.apuramento_turmas import criar_novas_turmas

        c = catecumeno("_Teste Apur Botao")
        origem = turma(fase("_Teste Apur Fase Botao", fase_seguinte_transita=FASE_B), [c])
        doc = self.apuramento(origem, {c.name: "Transita"})
        r = criar_novas_turmas(doc.name)
        self.assertTrue(r["success"])
        self.assertEqual(frappe.db.get_value("Apuramento de Turmas", doc.name, "docstatus"), 1)
        self.assertFalse(criar_novas_turmas(doc.name)["success"])

    def test_cancelar_desfaz_tudo(self):
        f = fase("_Teste Apur Fase Cancel", fase_seguinte_transita=FASE_B)
        existente = turma(f, [catecumeno("_Teste Apur Cancel Ja La")], ano_nome=ANO_SEGUINTE)
        vai, fica, sai = (catecumeno(f"_Teste Apur Cancel {n}") for n in ("Transita", "Permanece", "Desiste"))
        origem = turma(f, [vai, fica, sai])
        doc = self.apuramento(origem, {vai.name: "Transita", fica.name: "Permanece", sai.name: "Desistente"},
                              destino_repetentes="Adicionar às Turmas Existentes")
        doc.submit()
        criada = frappe.db.get_value("Catecumeno", vai.name, "turma")

        doc.cancel()

        self.assertEqual(frappe.db.get_value("Turma", origem.name, "status"), "Activo")
        self.assertFalse(frappe.db.exists("Turma", criada))                      # turma criada foi apagada
        self.assertEqual(nomes_na_turma(existente.name), {"_Teste Apur Cancel Ja La"})  # repetente retirado
        for c in (vai, fica, sai):
            self.assertEqual(frappe.db.get_value("Catecumeno", c.name, ["status", "turma", "fase"]),
                             ("Activo", origem.name, f))
        self.assertEqual(
            frappe.db.get_value("Turma Catecumenos", {"parent": origem.name, "catecumeno": sai.name}, "estado"), "Activo")
        # e pode ser feito de novo (emenda)
        novo = frappe.copy_doc(doc)
        novo.amended_from = doc.name
        novo.apuramento_novas_turmas = []
        novo.insert().submit()
        self.assertEqual(frappe.db.get_value("Turma", origem.name, "status"), "Inactivo")

    def test_transferido_depois_de_carregado_e_recusado(self):
        c = catecumeno("_Teste Apur Transf Depois")
        origem = turma(fase("_Teste Apur Fase TrDep", fase_seguinte_transita=FASE_B), [c])
        doc = self.apuramento(origem, {c.name: "Transita"})
        frappe.db.set_value("Catecumeno", c.name, "status", "Transferido")
        self.assertRaises(frappe.ValidationError, doc.submit)

    def test_carregar_ignora_quem_ja_saiu(self):
        from portal.catequese.apuramento_turmas import carregar_catecumenos_das_turmas

        fica, saiu, inactivo = (catecumeno(f"_Teste Apur Carregar {n}") for n in ("Fica", "Saiu", "Inactivo"))
        origem = turma(fase("_Teste Apur Fase Carregar", fase_seguinte_transita=FASE_B), [fica, saiu, inactivo])
        frappe.db.set_value("Catecumeno", saiu.name, "status", "Transferido")
        frappe.db.set_value("Turma Catecumenos", {"parent": origem.name, "catecumeno": inactivo.name}, "estado", "Inativo")
        nomes = {c["catecumeno"] for c in carregar_catecumenos_das_turmas(json.dumps([{"turma": origem.name, "incluir": 1}]))}
        self.assertEqual(nomes, {fica.name})

    def test_distribuicao_equilibrada(self):
        from portal.catequese.doctype.apuramento_de_turmas.apuramento_de_turmas import _distribuir_em_turmas

        cats = [{"catecumeno": f"C{i:02d}"} for i in range(50)]
        grupos = _distribuir_em_turmas(cats, 20, 25, 30)
        self.assertEqual([len(g["catecumenos"]) for g in grupos], [25, 25])
        self.assertEqual(_distribuir_em_turmas([], 20, 25, 30), [])


class TestNaoRecebeuSacramento(BaseCatequese):
    """Quem não recebe o sacramento desce para a fase "Se não receber" e depois transita com o grupo."""

    def preparacao(self, sac, linhas):
        doc = frappe.get_doc({"doctype": "Preparacao do Sacramento", "sacramento": sac,
                              "ano_lectivo": ANO, "data_do_sacramento": f"{ANO}-06-07"})
        for linha in linhas:
            doc.append("candidatos_sacramento_table", linha)
        return doc.insert()

    def apuramento(self, origem, resultados):
        return frappe.get_doc({
            "doctype": "Apuramento de Turmas", "ano_lectivo_actual": ANO, "ano_lectivo_seguinte": ANO_SEGUINTE,
            "fase_actual": origem.fase, "tamanho_minimo": 2, "tamanho_ideal": 3, "tamanho_maximo": 4,
            "apuramento_turmas": [{"turma": origem.name, "incluir": 1}],
            "apuramento_item": [{"catecumeno": n, "resultado": r, "status": "Activo", "turma_nome": origem.name}
                                for n, r in resultados.items()],
        }).insert()

    def test_crisma_nao_recebido_desce_e_transita_no_apuramento(self):
        sacramento("Crisma")
        f2 = fase("_Teste NR Crisma 2")
        f3 = fase("_Teste NR Crisma 3", fase_de_sacramento=1, sacramento="Crisma", fase_se_nao_receber=f2)
        frappe.db.set_value("Fase", f2, "fase_seguinte_transita", f3)
        sim, nao = catecumeno("_Teste NR Crismado"), catecumeno("_Teste NR Nao Crismado")
        colega = catecumeno("_Teste NR Colega 2")
        t3 = turma(f3, [sim, nao])
        t2 = turma(f2, [colega])

        self.preparacao("Crisma", [
            {"catecumeno": sim.name},
            {"catecumeno": nao.name, "situacao": "Não vai receber", "motivo_nao_recebe": "Faltas"},
        ]).submit()

        # passou logo para o 2º ano, marcado para transitar
        self.assertEqual(frappe.db.get_value("Catecumeno", nao.name, ["turma", "fase"]), (t2.name, f2))
        self.assertNotIn(nao.name, nomes_na_turma(t3.name))
        linha = frappe.db.get_value("Turma Catecumenos", {"parent": t2.name, "catecumeno": nao.name},
                                    ["transita_automatico", "pre_avaliacao"], as_dict=True)
        self.assertEqual((linha.transita_automatico, linha.pre_avaliacao), (1, "Transita"))

        # no apuramento do 2º ano transita para o 3º mesmo com "Permanece"; o colega fica
        self.apuramento(t2, {nao.name: "Permanece", colega.name: "Permanece"}).submit()
        self.assertEqual(frappe.db.get_value("Catecumeno", nao.name, "fase"), f3)
        self.assertEqual(frappe.db.get_value("Catecumeno", colega.name, "fase"), f2)

    def test_baptismo_so_desce_pelo_botao(self):
        sacramento("Baptismo")
        f4 = fase("_Teste NR Fase 4")
        f5 = fase("_Teste NR Fase 5 Bap", fase_de_sacramento=1, sacramento="Baptismo", fase_se_nao_receber=f4)
        sim, nao = catecumeno("_Teste NR Baptizado", baptismo=0), catecumeno("_Teste NR Nao Baptizado", baptismo=0)
        t5 = turma(f5, [sim, nao], catequista=None)
        t4 = turma(f4, [catecumeno("_Teste NR Colega 4")])

        prep = self.preparacao("Baptismo", [
            {"catecumeno": sim.name, "turma": t5.name},
            {"catecumeno": nao.name, "turma": t5.name, "situacao": "Não vai receber", "motivo_nao_recebe": "Faltas"},
        ])
        prep.submit()
        self.assertEqual(frappe.db.get_value("Catecumeno", nao.name, "turma"), t5.name)   # submeter não mexe

        prep.reload()
        prep.descer_quem_nao_recebeu()
        self.assertEqual(frappe.db.get_value("Catecumeno", nao.name, ["turma", "fase"]), (t4.name, f4))
        self.assertEqual(frappe.db.get_value("Turma Catecumenos", {"parent": t4.name, "catecumeno": nao.name},
                                             "transita_automatico"), 1)
        self.assertEqual(prep.descer_quem_nao_recebeu(), {"movidos": [], "sem_turma": []})   # não repete

    def test_sem_eucaristia_no_apuramento_vai_para_a_fase_indicada(self):
        sacramento("Eucaristia")
        f5 = fase("_Teste NR Fase 5")
        fa = fase("_Teste NR Aprof 1", fase_de_sacramento=1, sacramento="Eucaristia",
                  fase_seguinte_transita=FASE_B, fase_se_nao_receber=f5)
        com = catecumeno("_Teste NR Com Euc", baptismo=1, eucaristia=1)
        sem = catecumeno("_Teste NR Sem Euc", baptismo=1, eucaristia=0)
        origem = turma(fa, [com, sem])

        self.apuramento(origem, {com.name: "Transita", sem.name: "Transita"}).submit()

        self.assertEqual(frappe.db.get_value("Catecumeno", com.name, "fase"), FASE_B)
        nova = frappe.db.get_value("Catecumeno", sem.name, ["turma", "fase"], as_dict=True)
        self.assertEqual(nova.fase, f5)
        self.assertEqual(frappe.db.get_value("Turma", nova.turma, "ano_lectivo"), ANO_SEGUINTE)
        self.assertEqual(frappe.db.get_value("Turma Catecumenos", {"parent": nova.turma, "catecumeno": sem.name},
                                             "transita_automatico"), 1)

    def test_sem_baptismo_no_apuramento_segue_a_pauta(self):
        # No apuramento da 5ª Fase quem ainda não é baptizado não desce para a 4ª do ano seguinte
        # (perdia um ano): "Permanece" repete a 5ª, onde vão estar os colegas da 4ª.
        f4 = fase("_Teste NR Ap Fase 4")
        f5 = fase("_Teste NR Ap Fase 5", fase_de_sacramento=1, sacramento="Baptismo", fase_se_nao_receber=f4)
        c = catecumeno("_Teste NR Ap Sem Bap", baptismo=0)
        origem = turma(f5, [c])
        self.apuramento(origem, {c.name: "Permanece"}).submit()
        self.assertEqual(frappe.db.get_value("Catecumeno", c.name, "fase"), f5)

    def test_apuramento_nao_deixa_ninguem_da_turma_de_fora(self):
        from portal.catequese.apuramento_turmas import carregar_catecumenos_das_turmas

        c, esquecido = catecumeno("_Teste NR Na Lista"), catecumeno("_Teste NR Esquecido")
        origem = turma(fase("_Teste NR Fase Esq", fase_seguinte_transita=FASE_B), [c])
        frappe.db.set_value("Catecumeno", esquecido.name, "turma", origem.name)   # registo sim, lista não

        nomes = {x["catecumeno"] for x in carregar_catecumenos_das_turmas(
            json.dumps([{"turma": origem.name, "incluir": 1}]))}
        self.assertEqual(nomes, {c.name, esquecido.name})
        self.assertRaises(frappe.ValidationError, self.apuramento(origem, {c.name: "Transita"}).submit)


# ── Link para encarregados ────────────────────────────────────────────────────

class TestLinkEncarregados(BaseCatequese):
    # O nome da preparação é {sacramento}-{ano}: um ano de teste por teste
    _ano = 2100

    def setUp(self):
        frappe.set_user("Administrator")
        TestLinkEncarregados._ano += 1
        # o candidato novo recebe os dados do catecúmeno (sincronização), por isso o "Antigo" vem dele
        c = catecumeno(f"_Teste Link {TestLinkEncarregados._ano}", encarregado="Antigo")
        self.prep = frappe.get_doc({
            "doctype": "Preparacao do Sacramento", "sacramento": "Eucaristia",
            "ano_lectivo": ano(str(TestLinkEncarregados._ano)),
            "candidatos_sacramento_table": [{"catecumeno": c.name, "encarregado": "Antigo"}],
        }).insert()
        self.linha = self.prep.candidatos_sacramento_table[0].name

    def tearDown(self):
        frappe.set_user("Administrator")

    def test_sem_link_nao_ha_acesso(self):
        from portal.api import get_preparacao_sacramento

        frappe.set_user("Guest")
        self.assertRaises(frappe.PermissionError, get_preparacao_sacramento, self.prep.name)
        self.assertRaises(frappe.PermissionError, get_preparacao_sacramento, self.prep.name, "token-errado")

    def test_link_valido_permite_ver_e_editar_e_regista(self):
        from portal.api import atualizar_candidato_sacramento, get_preparacao_sacramento

        url = self.prep.gerar_link_encarregados(dias=1, permite_editar=1)
        token = url.split("t=")[1]

        frappe.set_user("Guest")
        dados = get_preparacao_sacramento(self.prep.name, token)
        self.assertTrue(dados["pode_editar"])
        self.assertEqual(len(dados["candidatos"]), 1)

        atualizar_candidato_sacramento(self.prep.name, self.linha, encarregado="Novo", t=token)
        frappe.set_user("Administrator")
        self.assertEqual(frappe.db.get_value("Candidatos ao Sacramento Table", self.linha, "encarregado"), "Novo")
        self.assertTrue(frappe.db.exists("Comment", {
            "reference_doctype": "Preparacao do Sacramento", "reference_name": self.prep.name,
            "content": ["like", "%Antigo%Novo%"],
        }))

    def test_link_so_leitura_nao_edita(self):
        from portal.api import atualizar_candidato_sacramento

        token = self.prep.gerar_link_encarregados(dias=1, permite_editar=0).split("t=")[1]
        frappe.set_user("Guest")
        self.assertRaises(frappe.PermissionError, atualizar_candidato_sacramento,
                          self.prep.name, self.linha, encarregado="X", t=token)

    def test_link_expirado_ou_revogado(self):
        from portal.api import get_preparacao_sacramento

        token = self.prep.gerar_link_encarregados(dias=1).split("t=")[1]
        frappe.db.set_value("Preparacao do Sacramento", self.prep.name, "link_expira_em",
                            add_to_date(now_datetime(), minutes=-1))
        frappe.set_user("Guest")
        self.assertRaises(frappe.PermissionError, get_preparacao_sacramento, self.prep.name, token)

        frappe.set_user("Administrator")
        token = self.prep.gerar_link_encarregados(dias=1).split("t=")[1]
        self.prep.reload()
        self.prep.revogar_link_encarregados()
        frappe.set_user("Guest")
        self.assertRaises(frappe.PermissionError, get_preparacao_sacramento, self.prep.name, token)

    def test_novo_link_invalida_o_anterior(self):
        from portal.api import get_preparacao_sacramento

        antigo = self.prep.gerar_link_encarregados(dias=1).split("t=")[1]
        self.prep.reload()
        novo = self.prep.gerar_link_encarregados(dias=1).split("t=")[1]
        frappe.set_user("Guest")
        self.assertRaises(frappe.PermissionError, get_preparacao_sacramento, self.prep.name, antigo)
        self.assertTrue(get_preparacao_sacramento(self.prep.name, novo))


# ── Qualidade dos dados ───────────────────────────────────────────────────────

class TestQualidadeDados(BaseCatequese):
    def test_todas_as_verificacoes_correm(self):
        from portal.catequese.page.qualidade_dados.qualidade_dados import VERIFICACOES, get_verificacoes

        resumo = get_verificacoes()  # executa cada verificação (apanha erros de SQL / campos)
        self.assertEqual(len(resumo), len(VERIFICACOES))
        for v in resumo:
            self.assertIsInstance(v["total"], int, v["chave"])

    def test_ignorar_alerta(self):
        from portal.catequese.page.qualidade_dados.qualidade_dados import get_registos, get_verificacoes, ignorar, repor

        chave = "cat_contacto_invalido"
        def nomes(ignorados=0):
            return {r.name for r in get_registos(chave, ignorados)}
        def resumo():
            return next(v for v in get_verificacoes() if v["chave"] == chave)

        c = catecumeno("_Teste QD Ignorar", contacto="123")
        self.assertIn(c.name, nomes())
        antes = resumo()
        self.assertEqual(ignorar(chave, json.dumps([c.name])), 1)
        self.assertEqual(ignorar(chave, json.dumps([c.name])), 0)   # duas vezes não duplica
        self.assertNotIn(c.name, nomes())
        self.assertIn(c.name, nomes(1))
        depois = resumo()
        self.assertEqual((depois["total"], depois["ignorados"]), (antes["total"] - 1, antes["ignorados"] + 1))

        frappe.db.set_value("Catecumeno", c.name, "contacto", "456")   # outro número errado: volta
        self.assertIn(c.name, nomes())
        ignorar(chave, json.dumps([c.name]))
        repor(chave, json.dumps([c.name]))
        self.assertIn(c.name, nomes())

        ignorar(chave, json.dumps([c.name]))
        frappe.delete_doc("Catecumeno", c.name)   # um alerta ignorado não impede de apagar

    def test_recalcular_idade(self):
        from portal.catequese.page.qualidade_dados.qualidade_dados import corrigir, get_registos

        c = catecumeno("_Teste QD Idade", data_de_nascimento="2015-03-10", idade=1)
        self.assertIn(c.name, {r.name for r in get_registos("cat_idade_errada")})
        corrigir("cat_idade_errada", json.dumps([c.name]))
        self.assertNotEqual(frappe.db.get_value("Catecumeno", c.name, "idade"), 1)
        self.assertNotIn(c.name, {r.name for r in get_registos("cat_idade_errada")})

    def test_saiu_mas_continua_na_turma(self):
        from portal.catequese.page.qualidade_dados.qualidade_dados import corrigir, get_registos

        c = catecumeno("_Teste QD Saiu")
        t = turma(FASE_A, [c])
        frappe.db.set_value("Catecumeno", c.name, "status", "Transferido")
        linhas = [r for r in get_registos("cat_saiu_mas_na_turma") if r.catecumeno == c.name]
        self.assertEqual(len(linhas), 1)
        corrigir("cat_saiu_mas_na_turma", json.dumps([linhas[0].name]))
        self.assertEqual(
            frappe.db.get_value("Turma Catecumenos", {"parent": t.name, "catecumeno": c.name}, "estado"), "Inativo")

    def test_crismado_na_lista_como_inativo_nao_e_divergente(self):
        from portal.catequese.page.qualidade_dados.qualidade_dados import get_registos

        crismado, colega = catecumeno("_Teste QD Crismado"), catecumeno("_Teste QD Colega")
        t = turma(FASE_A, [crismado, colega])
        frappe.db.set_value("Catecumeno", crismado.name, {"status": "Crismado", "turma": "", "fase": ""})
        frappe.db.set_value("Turma Catecumenos", {"parent": t.name, "catecumeno": crismado.name}, "estado", "Inativo")
        frappe.db.set_value("Catecumeno", colega.name, "turma", "")   # este sim está errado

        nomes = {r.name for r in get_registos("cat_turma_divergente")}
        self.assertNotIn(crismado.name, nomes)
        self.assertIn(colega.name, nomes)

    def test_pauta_permanece_com_motivo_de_desistente(self):
        from portal.catequese.page.qualidade_dados.qualidade_dados import corrigir, get_registos

        cs = [catecumeno(f"_Teste QD Pauta {i}") for i in range(4)]
        ano_da_pauta = ano("2604")
        t = turma(FASE_A, cs, ano_nome=ano_da_pauta)
        motivos = ("Nunca apareceu", "Falta de comparência", "Idade")
        for r, m in zip(t.lista_catecumenos, motivos):
            r.pre_avaliacao, r.motivo_permanencia = "Permanece", m
        t.save()
        nunca, falta, _idade, sem = [r.name for r in t.lista_catecumenos]

        with patch("portal.catequese.page.pauta.pauta.ano_actual", return_value=ano_da_pauta):
            linhas = {r.name: r.indicio for r in get_registos("pauta_talvez_desistente")}
            self.assertEqual(linhas, {nunca: "Claro", falta: "A confirmar"})
            self.assertEqual([r.name for r in get_registos("pauta_sem_resultado")], [sem])

            self.assertEqual(corrigir("pauta_talvez_desistente", json.dumps([nunca])), 1)
            self.assertEqual(corrigir("pauta_sem_resultado", json.dumps([sem, falta]), "Transita"), 1)   # só quem não tem
            self.assertEqual(get_registos("pauta_sem_resultado"), [])

        campos = ["pre_avaliacao", "motivo_permanencia", "motivo_desistencia"]
        self.assertEqual(frappe.db.get_value("Turma Catecumenos", nunca, campos), ("Desistente", None, "Nunca apareceu"))
        self.assertEqual(frappe.db.get_value("Turma Catecumenos", falta, "pre_avaliacao"), "Permanece")
        self.assertEqual(frappe.db.get_value("Turma Catecumenos", sem, "pre_avaliacao"), "Transita")

    def test_sacramentos_fora_de_ordem(self):
        from portal.catequese.page.qualidade_dados.qualidade_dados import corrigir

        c = catecumeno("_Teste QD Ordem", baptismo=0, eucaristia=0, crisma=1)
        corrigir("sac_ordem", json.dumps([c.name]))
        self.assertEqual(frappe.db.get_value("Catecumeno", c.name, ["baptismo", "eucaristia"]), (1, 1))

    def test_turma_vazia_inactivada(self):
        from portal.catequese.page.qualidade_dados.qualidade_dados import corrigir, get_registos

        t = turma(FASE_A)
        self.assertIn(t.name, {r.name for r in get_registos("turma_vazia")})
        corrigir("turma_vazia", json.dumps([t.name]))
        self.assertEqual(frappe.db.get_value("Turma", t.name, "status"), "Inactivo")

    def test_contacto_invalido(self):
        from portal.catequese.page.qualidade_dados.qualidade_dados import _contacto_invalido

        self.assertFalse(_contacto_invalido("+258 84 123 4567"))
        self.assertFalse(_contacto_invalido("841234567 / 827654321"))
        self.assertTrue(_contacto_invalido("21 123 456"))

    def test_corrigir_sexo_propaga_para_a_turma(self):
        from portal.catequese.page.qualidade_dados.qualidade_dados import corrigir, get_registos

        c = catecumeno("_Teste QD Sexo", sexo="")
        t = turma(FASE_A, [c])
        self.assertIn(c.name, {r.name for r in get_registos("cat_sem_sexo")})

        corrigir("cat_sem_sexo", json.dumps([c.name]), "Masculino")

        self.assertEqual(frappe.db.get_value("Catecumeno", c.name, "sexo"), "Masculino")
        self.assertEqual(
            frappe.db.get_value("Turma Catecumenos", {"parent": t.name, "catecumeno": c.name}, "sexo"), "Masculino"
        )

    def test_valor_invalido_e_recusado(self):
        from portal.catequese.page.qualidade_dados.qualidade_dados import corrigir

        c = catecumeno("_Teste QD Invalido")
        self.assertRaises(frappe.ValidationError, corrigir, "cat_sem_sexo", json.dumps([c.name]), "Outro")

    def test_alinhar_turma(self):
        from portal.catequese.page.qualidade_dados.qualidade_dados import corrigir

        c = catecumeno("_Teste QD Alinhar")
        t = turma(FASE_A, [c])
        frappe.db.set_value("Catecumeno", c.name, "turma", None)

        corrigir("cat_turma_divergente", json.dumps([c.name]))
        self.assertEqual(frappe.db.get_value("Catecumeno", c.name, ["turma", "fase"]), (t.name, FASE_A))


# ── Definições e ano lectivo ──────────────────────────────────────────────────

class TestRenovacao(BaseCatequese):
    """Renovação marcada na turma: valor e data, página Renovações e entrega do dinheiro."""

    def setUp(self):
        frappe.set_user("Administrator")
        s = frappe.get_single("Catequese Settings")
        s.valor_renovacao = 500
        s.save()
        frappe.clear_document_cache("Catequese Settings", "Catequese Settings")

    def tearDown(self):
        frappe.clear_document_cache("Catequese Settings", "Catequese Settings")

    def marcar(self, t, cat, valor):
        t.reload()
        next(r for r in t.lista_catecumenos if r.catecumeno == cat).renovacao = valor
        t.save()
        return frappe.db.get_value("Turma Catecumenos", {"parent": t.name, "catecumeno": cat},
                                   ["renovacao", "valor_renovacao", "data_renovacao"], as_dict=True)

    def test_sim_isento_e_nao(self):
        c = catecumeno("_Teste Renov Linha")
        t = turma(FASE_A, [c])
        r = self.marcar(t, c.name, "Sim")
        self.assertEqual((r.valor_renovacao, str(r.data_renovacao)), (500, frappe.utils.today()))
        r = self.marcar(t, c.name, "Isento")
        self.assertEqual(r.valor_renovacao, 0)
        self.assertTrue(r.data_renovacao)
        r = self.marcar(t, c.name, "Não")
        self.assertEqual((r.valor_renovacao, r.data_renovacao), (0, None))

    def test_mudar_o_valor_nas_definicoes_nao_altera_as_feitas(self):
        c = catecumeno("_Teste Renov Historico")
        t = turma(FASE_A, [c])
        self.marcar(t, c.name, "Sim")
        s = frappe.get_single("Catequese Settings")
        s.valor_renovacao = 700
        s.save()
        frappe.clear_document_cache("Catequese Settings", "Catequese Settings")
        t.reload()
        t.save()
        self.assertEqual(frappe.db.get_value("Turma Catecumenos", {"parent": t.name, "catecumeno": c.name}, "valor_renovacao"), 500)

    def test_pagina_e_entrega(self):
        from portal.catequese.page.renovacoes.renovacoes import get_dados, registar_entrega

        cs = [catecumeno(f"_Teste Renov Pag {i}") for i in range(4)]
        t = turma(FASE_A, cs, ano_nome=ano("2601"))
        self.marcar(t, cs[0].name, "Sim")
        self.marcar(t, cs[1].name, "Isento")
        t.reload()
        next(r for r in t.lista_catecumenos if r.catecumeno == cs[3].name).pre_avaliacao = "Desistente"
        t.save()

        def linha():
            return next(x for x in get_dados("2601")["turmas"] if x["name"] == t.name)

        x = linha()
        # o desistente não conta como esperado
        self.assertEqual((x["esperados"], x["renovados"], x["isentos"], x["valor"]), (3, 2, 1, 500))
        self.assertIn(cs[2].name, {r.catecumeno for r in get_dados("2601")["por_renovar"]})
        self.assertNotIn(cs[3].name, {r.catecumeno for r in get_dados("2601")["por_renovar"]})
        self.assertIn("Desistente", frappe.get_meta("Turma Catecumenos").get_field("renovacao").depends_on or "")

        # turmas da fase do Crisma e crismados não renovam
        fase("_Teste Fase Crisma Final", fase_de_sacramento=1, sacramento="Crisma")
        final = turma("_Teste Fase Crisma Final", [catecumeno("_Teste Renov Crisma Final")], ano_nome="2601")
        self.assertNotIn(final.name, {x["name"] for x in get_dados("2601")["turmas"]})
        frappe.db.set_value("Catecumeno", cs[2].name, "status", "Crismado")
        self.assertEqual(linha()["esperados"], 2)
        frappe.db.set_value("Catecumeno", cs[2].name, "status", "Activo")

        r = registar_entrega(t.name)
        self.assertEqual(r["valor"], 500)
        receita = frappe.get_doc("Receita Catequese", r["receita"])
        self.assertEqual((receita.fonte, receita.ano_lectivo, receita.turma), ("Renovação", "2601", t.name))
        self.assertEqual(linha()["por_entregar"], 0)
        self.assertRaises(frappe.ValidationError, registar_entrega, t.name)

        # mais tarde o catequista recebe outra renovação: nova entrega, a primeira fica
        self.marcar(t, cs[2].name, "Sim")
        self.assertEqual(linha()["por_entregar"], 500)
        r2 = registar_entrega(t.name)
        x = linha()
        self.assertEqual((x["entregue"], x["por_entregar"]), (1000, 0))
        self.assertEqual([e.name for e in x["entregas"]], [r["receita"], r2["receita"]])


class TestPauta(BaseCatequese):
    def test_pagina_conta_por_turma(self):
        from portal.catequese.page.pauta.pauta import get_dados

        cs = [catecumeno(f"_Teste PreAval {i}") for i in range(5)]
        t = turma(FASE_A, cs, ano_nome=ano("2602"))
        t.reload()
        res = {cs[0].name: "Transita", cs[1].name: "Permanece", cs[2].name: "Desistente"}
        for r in t.lista_catecumenos:
            r.pre_avaliacao = res.get(r.catecumeno)
        t.save()
        frappe.db.set_value("Catecumeno", cs[4].name, "status", "Transferido")  # saiu: não conta

        d = get_dados("2602")
        x = next(x for x in d["turmas"] if x["name"] == t.name)
        self.assertEqual((x["esperados"], x["avaliados"], x["falta"]), (4, 3, 1))
        self.assertEqual((x["Transita"], x["Permanece"], x["Desistente"]), (1, 1, 1))
        self.assertIsNone(x["apuramento"])
        self.assertEqual([r.catecumeno for r in d["por_avaliar"] if r.turma == t.name], [cs[3].name])

        # turmas da fase do Crisma ficam fora
        fase("_Teste Fase Crisma Final", fase_de_sacramento=1, sacramento="Crisma")
        final = turma("_Teste Fase Crisma Final", [catecumeno("_Teste PreAval Crisma")], ano_nome="2602")
        self.assertNotIn(final.name, {x["name"] for x in get_dados("2602")["turmas"]})


class TestPortalPublico(BaseCatequese):
    def _settings(self, **valores):
        s = frappe.get_single("Catequese Settings")
        s.update(valores)
        s.save()
        frappe.clear_document_cache("Catequese Settings", "Catequese Settings")

    def test_menu_atalhos_e_pauta(self):
        from portal.portal_publico import get_config, get_pauta

        self._settings(menu_turmas=0, menu_pauta=1, atalho_pauta=1, pauta_publicada=0, inicio_catecumenos=0)
        c = get_config()
        self.assertNotIn("/turmas", c["menu"])
        self.assertNotIn("/pauta", c["menu"])        # pauta não publicada: sem link
        self.assertNotIn("/pauta", c["atalhos"])
        self.assertNotIn("catecumenos", c["inicio"])
        self.assertEqual(get_pauta(), {"publicada": False})

        cs = [catecumeno(f"_Teste Pauta {i}") for i in range(3)]
        t = turma(FASE_A, cs, ano_nome=ano("2603"))
        t.reload()
        res = {cs[0].name: "Transita", cs[1].name: "Desistente"}
        for r in t.lista_catecumenos:
            r.pre_avaliacao = res.get(r.catecumeno)
            r.motivo_desistencia = "Mudou de casa" if r.catecumeno == cs[1].name else None
        t.save()

        self._settings(pauta_publicada=1, pauta_ano="2603", pauta_mostrar_desistentes=0)
        self.assertIn("/pauta", get_config()["menu"])
        p = get_pauta()
        x = next(x for x in p["turmas"] if x["turma"] == t.name)
        self.assertEqual({a["nome"]: a["resultado"] for a in x["alunos"]}, {cs[0].name: "Transita", cs[2].name: None})
        self.assertEqual((x["transita"], x["a_confirmar"]), (1, 1))
        self.assertNotIn("Mudou de casa", frappe.as_json(p))   # nada de motivos nem contactos
        self.assertNotIn("841234567", frappe.as_json(p))

        self._settings(pauta_mostrar_desistentes=1)
        x = next(x for x in get_pauta()["turmas"] if x["turma"] == t.name)
        self.assertIn(cs[1].name, {a["nome"] for a in x["alunos"]})

    def test_aniversarios_desligados(self):
        from portal.api import get_catecumenos_aniversariantes
        from portal.portal_publico import get_config

        self._settings(aniversarios_publicos=1, menu_aniversarios=1, atalho_aniversarios=1, inicio_aniversarios=1)
        c = get_config()
        self.assertTrue(c["aniversarios"])
        self.assertIn("/aniversarios", c["menu"])
        self.assertIn("aniversarios", c["inicio"])

        self._settings(aniversarios_publicos=0)
        c = get_config()
        self.assertFalse(c["aniversarios"])
        self.assertNotIn("/aniversarios", c["menu"])
        self.assertNotIn("/aniversarios", c["atalhos"])
        self.assertNotIn("aniversarios", c["inicio"])
        self.assertEqual(get_catecumenos_aniversariantes("semana"), [])


class TestCatecumenosLivres(BaseCatequese):
    def test_so_aparecem_os_sem_turma_activa(self):
        from portal.catequese.queries import catecumenos_livres, turma_ocupada

        livre = catecumeno("_Teste Livre Sem Turma")
        ocupado = catecumeno("_Teste Livre Ocupado")
        antiga = catecumeno("_Teste Livre Turma Encerrada")
        inactivo = catecumeno("_Teste Livre Inactivo", status="Inactivo")
        t = turma(FASE_A, [ocupado])
        turma(FASE_A, [antiga], status="Inactivo")

        nomes = {r[0] for r in catecumenos_livres("Catecumeno", "_Teste Livre", "name", 0, 50, {})}
        self.assertIn(livre.name, nomes)
        self.assertIn(antiga.name, nomes)          # turma encerrada = livre
        self.assertNotIn(ocupado.name, nomes)      # já está numa turma activa: só pela Troca de Turma
        self.assertNotIn(inactivo.name, nomes)

        nomes = {r[0] for r in catecumenos_livres("Catecumeno", "_Teste Livre", "name", 0, 50,
                                                  {"excluir": [livre.name]})}
        self.assertNotIn(livre.name, nomes)        # já na lista da turma que se está a editar

        self.assertEqual(turma_ocupada(ocupado.name, "outra"), t.name)
        self.assertIsNone(turma_ocupada(ocupado.name, t.name))
        self.assertIsNone(turma_ocupada(antiga.name))


class TestLigacoesPartidas(BaseCatequese):
    """Restos de movimentos antigos, na página Qualidade dos Dados."""

    def test_nome_antigo_na_turma(self):
        from portal.catequese.page.qualidade_dados.qualidade_dados import corrigir, get_registos

        c = catecumeno("_Teste Dercio Bobo")
        t = turma(FASE_A, [c])
        linha = frappe.db.get_value("Turma Catecumenos", {"parent": t.name, "catecumeno": c.name}, "name")
        frappe.db.set_value("Turma Catecumenos", linha, "catecumeno", "_Teste Derrcio Bobo", update_modified=False)

        l = next(r for r in get_registos("cat_nome_antigo_na_turma") if r.name == linha)
        self.assertEqual((l.turma, l.nome_antigo, l.sugestao), (t.name, "_Teste Derrcio Bobo", c.name))
        self.assertIn(c.name, {r.name for r in get_registos("cat_fora_da_lista")})   # a turma não o tem

        corrigir("cat_nome_antigo_na_turma", json.dumps([linha]))
        self.assertEqual(nomes_na_turma(t.name), {c.name})
        self.assertNotIn(c.name, {r.name for r in get_registos("cat_fora_da_lista")})

    def test_fora_da_lista_e_preso_em_turma_inactiva(self):
        from portal.catequese.page.qualidade_dados.qualidade_dados import corrigir, get_registos

        fora = catecumeno("_Teste QD Fora Lista")
        t = turma(FASE_A)
        frappe.db.set_value("Catecumeno", fora.name, "turma", t.name)
        corrigir("cat_fora_da_lista", json.dumps([fora.name]))
        self.assertIn(fora.name, nomes_na_turma(t.name))

        preso = catecumeno("_Teste QD Preso")
        turma(FASE_A, [preso], status="Inactivo")
        self.assertIn(preso.name, {r.name for r in get_registos("cat_turma_inactiva")})
        corrigir("cat_turma_inactiva", json.dumps([preso.name]))
        self.assertEqual(frappe.db.get_value("Catecumeno", preso.name, ["turma", "status"]), (None, "Pendente"))


class TestRenovacaoAnoAnterior(BaseCatequese):
    def test_lembra_sem_misturar_com_este_ano(self):
        from portal.catequese.page.renovacoes.renovacoes import get_dados, marcar_renovado
        from portal.catequese.page.turmas.turmas import get_listas, get_turma

        pagou, falta, desist, novo = (catecumeno(f"_Teste Renov Ant {n}") for n in ("Pagou", "Falta", "Desist", "Novo"))
        velha = turma(FASE_A, [pagou, falta, desist], ano_nome=ano("2611"), status="Inactivo")
        for c, valores in ((pagou, {"renovacao": "Sim"}), (desist, {"pre_avaliacao": "Desistente"})):
            frappe.db.set_value("Turma Catecumenos", {"parent": velha.name, "catecumeno": c.name}, valores)
        nova = turma(FASE_B, [pagou, falta, desist, novo], ano_nome=ano("2612"))

        def lembrados():
            return [r.catecumeno for r in get_dados("2612")["anterior"]]

        d = get_dados("2612")
        self.assertEqual((d["ano_anterior"], lembrados()), ("2611", [falta.name]))
        self.assertEqual((d["anterior"][0].turma, d["anterior"][0].turma_antiga), (nova.name, velha.name))
        # as contas deste ano não mudam: os quatro são esperados e ninguém renovou ainda
        self.assertEqual((d["totais"]["esperados"], d["totais"]["renovados"]), (4, 0))
        self.assertEqual([l["catecumeno"] for l in get_turma(nova.name)["linhas"] if l["renov_anterior"]], [falta.name])
        folha = get_listas(frappe.as_json([nova.name]))["turmas"][0]
        self.assertEqual([c["nome"] for c in folha["catecumenos"] if c["renov_anterior"]], [falta.name])

        # ao regularizar grava-se no ano antigo, e sai da lista; a renovação deste ano continua por fazer
        marcar_renovado([d["anterior"][0].linha], "Sim", valor=100, registar_receita=0)
        self.assertEqual(lembrados(), [])
        self.assertEqual(get_dados("2612")["totais"]["renovados"], 0)
        self.assertIn(falta.name, {r.catecumeno for r in get_dados("2611")["renovados"]})


class TestRenovacaoSemValor(BaseCatequese):
    def test_completar_renovacoes_antigas(self):
        from portal.catequese.page.renovacoes.renovacoes import completar, get_dados

        c = catecumeno("_Teste Renov Antiga")
        t = turma(FASE_A, [c], ano_nome=ano("2602"))
        linha = frappe.db.get_value("Turma Catecumenos", {"parent": t.name, "catecumeno": c.name}, "name")
        # como o portal antigo: só "Sim", sem valor nem data
        frappe.db.set_value("Turma Catecumenos", linha, {"renovacao": "Sim", "modified": "2602-01-15 10:00:00"},
                            update_modified=False)

        r = next(x for x in get_dados("2602")["renovados"] if x.linha == linha)
        self.assertTrue(r.sem_valor)
        self.assertEqual(str(r.alterado_em)[:10], "2602-01-15")

        completar([linha], valor=350)
        v = frappe.db.get_value("Turma Catecumenos", linha, ["valor_renovacao", "data_renovacao"])
        self.assertEqual((v[0], str(v[1])), (350, "2602-01-15"))   # data = última alteração


class TestRenovacaoCoordenacao(BaseCatequese):
    def test_marcar_renovado_pela_coordenacao(self):
        from portal.catequese.page.renovacoes.renovacoes import get_dados, marcar_renovado

        cs = [catecumeno(f"_Teste Renov Coord {i}") for i in range(2)]
        t = turma(FASE_A, cs, ano_nome=ano("2603"))
        linhas = [frappe.db.get_value("Turma Catecumenos", {"parent": t.name, "catecumeno": c.name}, "name") for c in cs]

        r = marcar_renovado(linhas, "Sim", valor=400, data="2603-02-01")
        self.assertEqual((r["marcadas"], r["valor"]), (2, 800))
        v = frappe.db.get_value("Turma Catecumenos", linhas[0],
                                ["renovacao", "valor_renovacao", "data_renovacao", "renovacao_coordenacao"], as_dict=True)
        self.assertEqual((v.renovacao, v.valor_renovacao, str(v.data_renovacao), v.renovacao_coordenacao),
                         ("Sim", 400, "2603-02-01", 1))
        receita = frappe.get_doc("Receita Catequese", r["receita"])
        self.assertEqual((receita.fonte, receita.valor, receita.ano_lectivo, receita.turma or None), ("Renovação", 800, "2603", None))

        # não entra no "por entregar" do catequista, mas conta como recebido
        d = get_dados("2603")
        x = next(x for x in d["turmas"] if x["name"] == t.name)
        self.assertEqual((x["renovados"], x["valor"], x["valor_coord"], x["por_entregar"]), (2, 0, 800, 0))
        # já renovados não são marcados de novo
        self.assertEqual(marcar_renovado(linhas, "Sim")["marcadas"], 0)


class TestMotivoPermanencia(BaseCatequese):
    def test_condicoes_vao_para_o_portal(self):
        from portal.api import _com_condicoes

        c = _com_condicoes([{"fieldname": "motivo_permanencia", "source": "turma_catecumenos"},
                            {"fieldname": "total_faltas", "source": "turma_catecumenos"}])
        self.assertEqual(c[0]["depends_on"], "eval:doc.pre_avaliacao=='Permanece'")
        self.assertIn("reqd", c[1])   # alias total_faltas → nr_de_faltas encontrado no DocType

    def test_origem_errada_e_corrigida(self):
        from portal.api import _origem_real

        # acrescentado à mão nas definições com a origem por defeito
        self.assertEqual(_origem_real("motivo_permanencia", "catecumeno"), "turma_catecumenos")
        self.assertEqual(_origem_real("motivo_permanencia", "turma_catecumenos"), "turma_catecumenos")

    def test_motivo_so_com_permanece(self):
        c = catecumeno("_Teste Motivo Permanencia")
        t = turma(FASE_A, [c])
        t.reload()
        t.lista_catecumenos[0].pre_avaliacao = "Permanece"
        t.lista_catecumenos[0].motivo_permanencia = "Muitas faltas no 2º trimestre"
        t.save()
        self.assertEqual(frappe.db.get_value("Turma Catecumenos", t.lista_catecumenos[0].name, "motivo_permanencia"),
                         "Muitas faltas no 2º trimestre")
        t.reload()
        t.lista_catecumenos[0].pre_avaliacao = "Transita"
        t.save()
        self.assertIsNone(frappe.db.get_value("Turma Catecumenos", t.lista_catecumenos[0].name, "motivo_permanencia"))

    def test_motivo_desistencia_so_com_desistente(self):
        c = catecumeno("_Teste Motivo Desistencia")
        t = turma(FASE_A, [c])
        t.reload()
        linha = t.lista_catecumenos[0]
        linha.pre_avaliacao = "Desistente"
        linha.motivo_desistencia = "Mudou de paróquia"
        linha.motivo_permanencia = "não devia ficar"
        t.save()
        motivos = frappe.db.get_value("Turma Catecumenos", linha.name,
                                      ["motivo_desistencia", "motivo_permanencia"], as_dict=True)
        self.assertEqual(motivos.motivo_desistencia, "Mudou de paróquia")
        self.assertIsNone(motivos.motivo_permanencia)
        t.reload()
        t.lista_catecumenos[0].pre_avaliacao = "Permanece"
        t.save()
        self.assertIsNone(frappe.db.get_value("Turma Catecumenos", linha.name, "motivo_desistencia"))


class TestDefinicoesEAno(BaseCatequese):
    def tearDown(self):
        frappe.clear_document_cache("Catequese Settings", "Catequese Settings")

    def definir(self, **valores):
        s = frappe.get_single("Catequese Settings")
        s.update(valores)
        s.save()
        frappe.clear_document_cache("Catequese Settings", "Catequese Settings")

    def test_definicao_usa_padrao_quando_vazia(self):
        from portal.catequese.utils import PADROES, definicao

        # define os três tamanhos: outros testes da classe podem ter deixado valores diferentes
        self.definir(tamanho_minimo=0, tamanho_ideal=0, tamanho_maximo=0)
        self.assertEqual(definicao("tamanho_ideal"), PADROES["tamanho_ideal"])
        self.definir(tamanho_minimo=20, tamanho_ideal=22, tamanho_maximo=30)
        self.assertEqual(definicao("tamanho_ideal"), 22)

    def test_tamanhos_incoerentes_sao_recusados(self):
        s = frappe.get_single("Catequese Settings")
        s.update({"tamanho_minimo": 30, "tamanho_ideal": 25, "tamanho_maximo": 20})
        self.assertRaises(frappe.ValidationError, s.save)

    def test_ano_actual_vem_das_definicoes(self):
        from portal.catequese.utils import ano_actual

        self.definir(ano_lectivo_actual=ANO)
        self.assertEqual(ano_actual(), ANO)

    def test_apuramento_usa_tamanhos_das_definicoes(self):
        self.definir(tamanho_minimo=5, tamanho_ideal=6, tamanho_maximo=7)
        c = catecumeno("_Teste Def Apur")
        origem = turma(fase("_Teste Def Fase", fase_seguinte_transita=FASE_B), [c])
        doc = frappe.get_doc({
            "doctype": "Apuramento de Turmas", "ano_lectivo_actual": ANO, "ano_lectivo_seguinte": ANO_SEGUINTE,
            "fase_actual": origem.fase, "apuramento_turmas": [{"turma": origem.name, "incluir": 1}],
            "apuramento_item": [{"catecumeno": c.name, "resultado": "Transita", "turma_nome": origem.name}],
        }).insert()
        self.assertEqual((doc.tamanho_minimo, doc.tamanho_ideal, doc.tamanho_maximo), (5, 6, 7))

    def test_criar_ano_e_definir_actual(self):
        from portal.catequese.page.abrir_encerrar_ano.abrir_encerrar_ano import criar_ano, definir_ano_actual
        from portal.catequese.utils import ano_actual

        self.definir(ano_lectivo_actual=ANO)
        criar_ano("2099")
        self.assertEqual(frappe.db.get_value("Ano Lectivo", "2099", "estado"), "Planeado")

        definir_ano_actual("2099")
        frappe.clear_document_cache("Catequese Settings", "Catequese Settings")
        self.assertEqual(ano_actual(), "2099")
        self.assertEqual(frappe.db.get_value("Ano Lectivo", "2099", "estado"), "Em curso")
        self.assertEqual(frappe.db.get_value("Ano Lectivo", ANO, "estado"), "Encerrado")

    def test_estado_mostra_fase_por_apurar_e_encerra_turmas(self):
        from portal.catequese.page.abrir_encerrar_ano.abrir_encerrar_ano import encerrar_turmas, get_estado

        t = turma(fase("_Teste Estado Fase"), [catecumeno("_Teste Estado")])
        estado = get_estado(ANO)
        apuramento = next(p for p in estado["encerrar"] if p["chave"] == "apuramento")
        item = next(i for i in apuramento["itens"] if i["texto"] == "_Teste Estado Fase")
        self.assertEqual(item["estado"], "pendente")
        self.assertIn("Fase Seguinte", item["nota"])  # fase sem fase seguinte configurada

        self.assertGreaterEqual(encerrar_turmas(ANO), 1)
        self.assertEqual(frappe.db.get_value("Turma", t.name, "status"), "Inactivo")

    def test_preparacao_recebe_valores_do_sacramento(self):
        s = frappe.get_single("Catequese Settings")
        s.set("valores_sacramento", [{"sacramento": "Crisma", "valor_ofertorio": 500, "valor_fotos": 150}])
        s.save()
        frappe.clear_document_cache("Catequese Settings", "Catequese Settings")

        ano_nome = ano("2098")
        prep = frappe.get_doc({"doctype": "Preparacao do Sacramento", "sacramento": "Crisma",
                               "ano_lectivo": ano_nome, "valor_fotos": 99}).insert()
        self.assertEqual(prep.valor_ofertorio, 500)
        self.assertEqual(prep.valor_fotos, 99)  # valor indicado à mão não é substituído

    def test_configuracao_do_portal_vem_das_definicoes(self):
        from portal import api

        s = frappe.get_single("Catequese Settings")
        s.set("sections", [{"section_key": "teste", "label": "Secção Teste", "icon": "User"}])
        s.save()
        frappe.clear_document_cache("Catequese Settings", "Catequese Settings")
        for attr in ("_portal_section_config", "_portal_field_config"):
            if hasattr(frappe.local, attr):
                delattr(frappe.local, attr)

        self.assertEqual([x["section_key"] for x in api._load_section_config()], ["teste"])


# ── Proposta do Plano (rollover) ──────────────────────────────────────────────

class TestPropostaPlano(BaseCatequese):
    _ano = 2200

    def setUp(self):
        frappe.set_user("Administrator")
        # cada teste usa um par de anos próprio (só pode haver uma proposta por ano de destino)
        TestPropostaPlano._ano += 2
        self.origem = ano(str(TestPropostaPlano._ano))
        self.destino = ano(str(TestPropostaPlano._ano + 1))
        for nome, data in (("Retiro de Teste", f"{self.origem}-02-07"),
                           ("Festa de Teste", f"{self.origem}-06-20")):
            frappe.get_doc({"doctype": "Actividade do Plano", "actividade": nome, "estado": "Realizada",
                            "ano_lectivo": self.origem, "data": data, "local": "Igreja"}).insert()

    def gerar(self):
        from portal.catequista.doctype.proposta_do_plano.proposta_do_plano import gerar_proposta
        return frappe.get_doc("Proposta do Plano", gerar_proposta(self.origem, self.destino))

    def test_gerar_copia_para_o_ano_seguinte(self):
        p = self.gerar()
        self.assertEqual(p.docstatus, 0)
        self.assertEqual(len(p.itens), 2)
        for it in p.itens:
            self.assertEqual(str(it.data)[:4], self.destino)
            self.assertEqual(it.origem, "Rollover")

    def test_so_uma_proposta_por_ano(self):
        from portal.catequista.doctype.proposta_do_plano.proposta_do_plano import gerar_proposta

        self.gerar()
        self.assertRaises(frappe.ValidationError, gerar_proposta, self.origem, self.destino)

    def test_editar_apagar_acrescentar_e_finalizar(self):
        from portal.catequista.doctype.proposta_do_plano.proposta_do_plano import finalizar, guardar_itens

        p = self.gerar()
        itens = [{"name": p.itens[0].name, "actividade": "Retiro Alterado", "data": f"{self.destino}-03-01"},
                 {"actividade": "Actividade Nova", "data": f"{self.destino}-05-05", "notas": "decidido na reunião"}]
        doc = guardar_itens(p.name, json.dumps(itens), notas="Notas da reunião")
        self.assertEqual([i["actividade"] for i in doc["itens"]], ["Retiro Alterado", "Actividade Nova"])
        self.assertEqual(doc["itens"][1]["origem"], "Nova")

        finalizar(p.name)
        p.reload()
        self.assertEqual(p.docstatus, 1)
        criadas = frappe.get_all("Actividade do Plano", filters={"proposta": p.name},
                                 fields=["actividade", "ano_lectivo", "estado"])
        self.assertEqual({c.actividade for c in criadas}, {"Retiro Alterado", "Actividade Nova"})
        self.assertTrue(all(c.ano_lectivo == self.destino and c.estado == "Pendente" for c in criadas))
        self.assertTrue(all(i.actividade_criada for i in p.itens))
        self.assertRaises(frappe.ValidationError, guardar_itens, p.name, json.dumps(itens))

    def test_cancelar_apaga_as_actividades(self):
        from portal.catequista.doctype.proposta_do_plano.proposta_do_plano import finalizar

        p = self.gerar()
        finalizar(p.name)
        p.reload()
        p.cancel()
        self.assertEqual(frappe.db.count("Actividade do Plano", {"proposta": p.name}), 0)

    def test_cancelar_recusado_se_ja_comecou(self):
        from portal.catequista.doctype.proposta_do_plano.proposta_do_plano import finalizar

        p = self.gerar()
        finalizar(p.name)
        p.reload()
        frappe.db.set_value("Actividade do Plano", p.itens[0].actividade_criada, "estado", "Realizada")
        self.assertRaises(frappe.ValidationError, p.cancel)

    def test_nao_repete_actividades_ja_no_destino(self):
        frappe.get_doc({"doctype": "Actividade do Plano", "actividade": "Festa de Teste", "estado": "Pendente",
                        "ano_lectivo": self.destino}).insert()
        p = self.gerar()
        self.assertEqual([i.actividade for i in p.itens], ["Retiro de Teste"])

    def test_dias_de_fim_de_semana_mantidos(self):
        from datetime import date

        from portal.catequista.doctype.proposta_do_plano.proposta_do_plano import _um_ano_depois

        self.assertEqual(_um_ano_depois(date(2026, 2, 7)), date(2027, 2, 6))   # sábado → sábado
        self.assertEqual(_um_ano_depois(date(2026, 3, 18)), date(2027, 3, 18))  # dia útil: mesma data
        self.assertEqual(_um_ano_depois(date(2024, 2, 29)), date(2025, 2, 28))

    def test_externas_a_confirmar_e_extraordinarias_excluidas(self):
        from portal.catequista.doctype.proposta_do_plano.proposta_do_plano import finalizar

        frappe.get_doc({"doctype": "Actividade do Plano", "actividade": "Formação da Zona", "estado": "Realizada",
                        "ano_lectivo": self.origem, "data": f"{self.origem}-04-04", "orador": "Coordenação ZV"}).insert()
        frappe.get_doc({"doctype": "Actividade do Plano", "actividade": "Feira Bíblica", "estado": "Realizada",
                        "ano_lectivo": self.origem, "data": f"{self.origem}-10-04", "so_este_ano": 1}).insert()
        p = self.gerar()
        itens = {i.actividade: i for i in p.itens}
        self.assertEqual((itens["Formação da Zona"].organizador, itens["Formação da Zona"].a_confirmar), ("Zona V", 1))
        self.assertEqual(itens["Feira Bíblica"].incluir, 0)
        self.assertEqual(itens["Festa de Teste"].a_confirmar, 0)

        finalizar(p.name)
        criadas = set(frappe.get_all("Actividade do Plano", filters={"proposta": p.name}, pluck="actividade"))
        self.assertNotIn("Feira Bíblica", criadas)
        self.assertIn("Formação da Zona", criadas)
        self.assertEqual(frappe.db.get_value("Actividade do Plano", {"proposta": p.name, "actividade": "Formação da Zona"},
                                             ["organizador", "a_confirmar"]), ("Zona V", 1))


class TestOrganizador(BaseCatequese):
    def test_classificar_pelas_palavras(self):
        from portal.catequese.utils import classificar_organizador

        self.assertEqual(classificar_organizador("Actualização dos programas", "Formação", "Coordenação ZV"), "Zona V")
        self.assertEqual(classificar_organizador("Dia Arquidiocesano do Catequista", "", "Vigararia"), "Arquidiocese")
        self.assertEqual(classificar_organizador("Formação a nível das vigararias"), "Vigararia")
        self.assertEqual(classificar_organizador("Festa da Criança", "Festa", "Coordenação"), "Paróquia")

    def test_relatorio_ignora_canceladas_por_outros(self):
        from portal.catequista.relatorio_anual.dados import resumo_actividades

        a = ano("2019")  # ano passado: o relatório só conta actividades até hoje
        for nome, estado, org in (("P1", "Realizada", "Paróquia"), ("P2", "Realizada", "Paróquia"),
                                  ("P3", "Cancelada", "Paróquia"), ("Z1", "Cancelada", "Zona V")):
            frappe.get_doc({"doctype": "Actividade do Plano", "actividade": f"_Teste Rel {nome}", "estado": estado,
                            "ano_lectivo": a, "data": f"{a}-03-01", "organizador": org}).insert()
        r = resumo_actividades(a)
        self.assertEqual((r["realizadas"], r["previstas"]), (2, 3))   # a da zona não conta
        self.assertEqual(r["taxa"], 67)
        self.assertIn("_Teste Rel Z1", r["canceladas_externas"])
        self.assertNotIn("_Teste Rel Z1", r["nao_realizadas"])

    def test_qualidade_classifica_actividades_existentes(self):
        from portal.catequese.page.qualidade_dados.qualidade_dados import corrigir, get_registos

        act = frappe.get_doc({"doctype": "Actividade do Plano", "actividade": "_Teste Dia do catequista da Zona V",
                              "estado": "Pendente", "ano_lectivo": ANO, "data": f"{ANO}-07-11"}).insert()
        self.assertIn(act.name, {r.name for r in get_registos("plano_externas_por_classificar")})
        corrigir("plano_externas_por_classificar", json.dumps([act.name]))
        self.assertEqual(frappe.db.get_value("Actividade do Plano", act.name, ["organizador", "a_confirmar"]),
                         ("Zona V", 1))


# ── Página Turmas ─────────────────────────────────────────────────────────────

class TestPaginaTurmas(BaseCatequese):
    API = "portal.catequese.page.turmas.turmas"

    def linha(self, turma_nome, cat):
        return frappe.db.get_value("Turma Catecumenos", {"parent": turma_nome, "catecumeno": cat}, "name")

    def test_lista_e_turma(self):
        from portal.catequese.page.turmas.turmas import get_lista, get_turma

        c1, c2 = catecumeno("_Teste PT Um"), catecumeno("_Teste PT Dois")
        t = turma(FASE_A, [c1, c2])
        frappe.db.set_value("Turma Catecumenos", self.linha(t.name, c1.name), "pre_avaliacao", "Transita")

        x = next(x for x in get_lista(ANO)["turmas"] if x["name"] == t.name)
        self.assertEqual((x["total"], x["pauta"]), (2, {"feitos": 1, "esperados": 2}))
        self.assertIn([c1.name, c1.encarregado], x["nomes"])

        d = get_turma(t.name)
        self.assertEqual({l["catecumeno"] for l in d["linhas"]}, {c1.name, c2.name})
        self.assertEqual(d["contagens"]["pauta"], {"feitos": 1, "esperados": 2})

    def test_guardar_linhas_segue_as_regras_da_turma(self):
        from portal.catequese.page.turmas.turmas import guardar_linhas

        c = catecumeno("_Teste PT Guardar")
        t = turma(FASE_A, [c])
        n = self.linha(t.name, c.name)
        frappe.db.set_value("Turma Catecumenos", n, "estado", "Pendente")

        d = guardar_linhas(t.name, json.dumps({n: {"pre_avaliacao": "Transita", "renovacao": "Isento",
                                                   "encarregado": "Novo Encarregado"}}))
        l = next(l for l in d["linhas"] if l["name"] == n)
        self.assertEqual((l["pre_avaliacao"], l["estado"], l["renovacao"]), ("Transita", "Activo", "Isento"))
        self.assertTrue(l["data_renovacao"])                     # preenchida como no formulário
        self.assertEqual(frappe.db.get_value("Catecumeno", c.name, "encarregado"), "Novo Encarregado")

    def test_campos_dos_dialogos_vem_do_doctype(self):
        from portal.catequese.page.turmas.turmas import campos_linha, campos_turma, guardar_linhas

        linha = {df["fieldname"] for df in campos_linha() if df.get("fieldname")}
        self.assertTrue({"estado", "pre_avaliacao", "renovacao", "observacoes", "padrinhos"} <= linha)
        self.assertFalse({"catecumeno", "turma", "fase", "transita_automatico"} & linha)   # geridos / só leitura
        turma_ = {df["fieldname"] for df in campos_turma() if df.get("fieldname")}
        self.assertTrue({"dia", "hora", "local", "catequista", "catequista_adj"} <= turma_)
        self.assertFalse({"lista_catecumenos", "catecismo", "contacto", "catequistas", "status"} & turma_)
        tipos = [df["fieldtype"] for df in campos_linha()]
        self.assertNotEqual(tipos[0], "Column Break")

        # o servidor só aceita os campos editáveis
        c = catecumeno("_Teste PT Campos")
        t = turma(FASE_A, [c])
        n = self.linha(t.name, c.name)
        guardar_linhas(t.name, json.dumps({n: {"transita_automatico": 1, "nr_de_faltas": 4}}))
        self.assertEqual(frappe.db.get_value("Turma Catecumenos", n, ["transita_automatico", "nr_de_faltas"]), (0, 4))

    def test_acrescentar_so_quem_nao_tem_turma(self):
        from portal.catequese.page.turmas.turmas import adicionar

        livre, ocupado = catecumeno("_Teste PT Livre", status="Pendente"), catecumeno("_Teste PT Ocupado")
        turma(FASE_B, [ocupado])
        t = turma(FASE_A)

        self.assertRaises(frappe.ValidationError, adicionar, t.name, json.dumps([ocupado.name]))
        adicionar(t.name, json.dumps([livre.name]))
        self.assertIn(livre.name, nomes_na_turma(t.name))
        self.assertEqual(frappe.db.get_value("Catecumeno", livre.name, ["turma", "status"]), (t.name, "Activo"))

    def test_saiu(self):
        from portal.catequese.page.turmas.turmas import saiu

        des, engano = catecumeno("_Teste PT Desistiu"), catecumeno("_Teste PT Engano")
        t = turma(FASE_A, [des, engano])

        saiu(t.name, json.dumps([self.linha(t.name, des.name)]), "Desistente", "Mudou de horário")
        l = frappe.db.get_value("Turma Catecumenos", self.linha(t.name, des.name),
                                ["estado", "pre_avaliacao", "motivo_desistencia"], as_dict=True)
        self.assertEqual((l.estado, l.pre_avaliacao, l.motivo_desistencia), ("Inativo", "Desistente", "Mudou de horário"))
        self.assertEqual(frappe.db.get_value("Catecumeno", des.name, "status"), "Inactivo")

        saiu(t.name, json.dumps([self.linha(t.name, engano.name)]), "Engano")
        self.assertNotIn(engano.name, nomes_na_turma(t.name))
        self.assertEqual(frappe.db.get_value("Catecumeno", engano.name, ["turma", "status"]), (None, "Pendente"))

    def test_criar_e_editar_turma(self):
        from portal.catequese.page.turmas.turmas import criar_turma, guardar_turma

        nome = criar_turma(json.dumps({"ano_lectivo": ANO, "fase": FASE_B, "dia": "Sabado", "local": "Sala 3"}))
        self.assertEqual(frappe.db.get_value("Turma", nome, ["fase", "status", "local"]), (FASE_B, "Activo", "Sala 3"))
        d = guardar_turma(nome, json.dumps({"hora": "9:30", "local": "Sala 4"}))
        self.assertEqual((d["turma"]["hora"], d["turma"]["local"]), ("9:30", "Sala 4"))


class TestPainelAtalhos(BaseCatequese):
    def test_todos_os_doctypes_da_app_tem_atalho_ou_estao_ocultos(self):
        from portal.catequese.page.painel_catequese.painel_catequese import OCULTOS, _modulos, _registos

        atalhos = {r["doctype"]: r for r in _registos()}
        self.assertEqual(atalhos["Apuramento de Turmas"]["grupo"], "Ano lectivo")
        self.assertEqual(atalhos["Apuramento de Turmas"]["rota"], "/app/apuramento-de-turmas")
        for dt in frappe.get_all("DocType", filters={"module": ["in", _modulos()], "istable": 0, "issingle": 0},
                                 pluck="name"):
            self.assertTrue(dt in atalhos or dt in OCULTOS, dt)

class TestPaginaTurmasPendentes(BaseCatequese):
    def test_sugere_a_turma_da_fase_com_menos_e_aloca(self):
        from portal.catequese.page.turmas.turmas import alocar, get_pendentes

        cheia = turma(FASE_A, [catecumeno(f"_Teste PP Ja {i}") for i in range(3)])
        vazia = turma(FASE_A)
        p1 = catecumeno("_Teste PP Espera 1", status="Pendente", fase=FASE_A)
        p2 = catecumeno("_Teste PP Espera 2", status="Pendente", fase=FASE_A)
        sem_fase = catecumeno("_Teste PP Sem Fase", status="Pendente")

        d = get_pendentes(ANO)
        sug = {p.name: p.sugestao for p in d["pendentes"]}
        self.assertEqual(sug[p1.name], vazia.name)           # a que tem menos
        self.assertEqual(sug[p2.name], vazia.name)           # 1 vs 3: continua a ser a vazia
        self.assertIsNone(sug[sem_fase.name])
        self.assertIn(cheia.name, {t.name for t in d["turmas"]})

        alocar(json.dumps({p1.name: vazia.name, p2.name: cheia.name}))
        self.assertEqual(frappe.db.get_value("Catecumeno", p1.name, ["turma", "status"]), (vazia.name, "Activo"))
        self.assertIn(p2.name, nomes_na_turma(cheia.name))
        self.assertNotIn(p1.name, {p.name for p in get_pendentes(ANO)["pendentes"]})

    def test_preso_em_turma_encerrada_aparece_e_alocar_e_tudo_ou_nada(self):
        from portal.catequese.page.turmas.turmas import alocar, get_pendentes

        preso = catecumeno("_Teste PP Preso")
        antiga = turma(FASE_A, [preso])
        frappe.db.set_value("Turma", antiga.name, "status", "Inactivo")
        ocupado = catecumeno("_Teste PP Ocupado")
        turma(FASE_B, [ocupado])
        nova = turma(FASE_A)

        linha = next(p for p in get_pendentes(ANO)["pendentes"] if p.name == preso.name)
        self.assertEqual(linha.turma_encerrada, antiga.name)

        # o ocupado já tem turma activa: falha tudo e o preso também não é alocado
        self.assertRaises(frappe.ValidationError, alocar, json.dumps({preso.name: nova.name, ocupado.name: nova.name}))
        frappe.db.rollback()

    def test_mudar_estado_com_observacao(self):
        from portal.catequese.page.turmas.turmas import get_pendentes, mudar_estado

        a = catecumeno("_Teste PP Desistiu", status="Pendente", fase=FASE_A)
        b = catecumeno("_Teste PP Falta Doc", fase=FASE_A)

        # Inactivo sem motivo: recusa
        self.assertRaises(frappe.ValidationError, mudar_estado, json.dumps([a.name]), "Inactivo", "")
        self.assertRaises(frappe.ValidationError, mudar_estado, json.dumps([a.name]), "Crismado", "x")

        mudar_estado(json.dumps([a.name]), "Inactivo", "Mudou de horário, já não vem")
        status, obs = frappe.db.get_value("Catecumeno", a.name, ["status", "observacoes"])
        self.assertEqual(status, "Inactivo")
        self.assertIn("Pendente → Inactivo", obs)
        self.assertIn("Mudou de horário", obs)

        mudar_estado(json.dumps([b.name]), "Pendente", "Falta a cédula")
        nomes = {p.name: p for p in get_pendentes(ANO)["pendentes"]}
        self.assertNotIn(a.name, nomes)                       # saiu da lista
        self.assertEqual(nomes[b.name].status, "Pendente")    # continua à espera
        self.assertIn("Falta a cédula", nomes[b.name].observacoes)

class TestPaginaApuramento(BaseCatequese):
    def _pauta(self, origem, resultados):
        for nome, res in resultados.items():
            frappe.db.set_value("Turma Catecumenos", {"parent": origem.name, "catecumeno": nome}, "pre_avaliacao", res)

    def test_resumo_e_fase_mostram_a_pauta(self):
        from portal.catequese.page.apuramento.apuramento import get_fase, get_resumo

        cs = [catecumeno(f"_Teste PA Res {i}") for i in range(3)]
        f = fase("_Teste PA Fase Res", fase_seguinte_transita=FASE_B)
        origem = turma(f, cs)
        self._pauta(origem, {cs[0].name: "Transita", cs[1].name: "Permanece"})

        linha = next(x for x in get_resumo(ANO)["fases"] if x["fase"] == f)
        self.assertEqual(linha["abertas"], 1)
        self.assertEqual((linha["pauta"]["Transita"], linha["pauta"]["Permanece"], linha["pauta"]["sem"]), (1, 1, 1))
        self.assertEqual(linha["fase_seguinte"], FASE_B)

        d = get_fase(ANO, f)
        self.assertEqual({i["catecumeno"] for i in d["itens"]}, {c.name for c in cs})
        self.assertTrue(all(i["linha"] for i in d["itens"]))     # cada um tem a sua linha (para gravar a pauta)
        self.assertEqual(d["regra"]["fase_seguinte"], FASE_B)
        self.assertEqual(d["seguinte"], ANO_SEGUINTE)

    def test_executar_submete_o_apuramento_e_desfazer_volta_atras(self):
        from portal.catequese.page.apuramento.apuramento import desfazer, executar, get_fase, pre_visualizar

        cs = [catecumeno(f"_Teste PA Ex {i}") for i in range(3)]
        f = fase("_Teste PA Fase Ex", fase_seguinte_transita=FASE_B)
        origem = turma(f, cs)
        self._pauta(origem, {cs[0].name: "Transita", cs[1].name: "Transita", cs[2].name: "Desistente"})
        opcoes = json.dumps({"tamanho_minimo": 2, "tamanho_ideal": 3, "tamanho_maximo": 4})

        prev = pre_visualizar(ANO, f, json.dumps([origem.name]), opcoes)
        self.assertEqual(prev["totais"]["transitam"], 2)
        self.assertEqual(prev["desistentes"], [cs[2].name])

        r = executar(ANO, f, json.dumps([origem.name]), opcoes)
        self.assertEqual(frappe.db.get_value("Apuramento de Turmas", r["name"], "docstatus"), 1)
        self.assertTrue(r["name"].startswith(f"APT-{ANO}-"))
        self.assertEqual(frappe.db.get_value("Turma", origem.name, "status"), "Inactivo")
        self.assertEqual(frappe.db.get_value("Catecumeno", cs[0].name, "fase"), FASE_B)
        self.assertEqual(frappe.db.get_value("Catecumeno", cs[2].name, "status"), "Inactivo")
        self.assertEqual(get_fase(ANO, f)["turmas"][0]["apurada_em"], r["name"])

        desfazer(r["name"])
        self.assertEqual(frappe.db.get_value("Turma", origem.name, "status"), "Activo")
        self.assertEqual(frappe.db.get_value("Catecumeno", cs[0].name, ["turma", "fase"]), (origem.name, f))

        # depois de desfeito pode apurar-se de novo (nome novo, sem chocar com o cancelado)
        r2 = executar(ANO, f, json.dumps([origem.name]), opcoes)
        self.assertNotEqual(r2["name"], r["name"])

    def test_executar_recusa_sem_pauta_e_turma_de_outra_fase(self):
        from portal.catequese.page.apuramento.apuramento import executar

        c = catecumeno("_Teste PA Sem Pauta")
        f = fase("_Teste PA Fase Sem", fase_seguinte_transita=FASE_B)
        origem = turma(f, [c])
        outra = turma(FASE_A)
        self.assertRaises(frappe.ValidationError, executar, ANO, f, json.dumps([origem.name]), "{}")
        self.assertRaises(frappe.ValidationError, executar, ANO, f, json.dumps([outra.name]), "{}")
        self.assertEqual(frappe.db.get_value("Turma", origem.name, "status"), "Activo")

class TestOrdemFases(FrappeTestCase):
    def test_percurso_pelo_nome_mesmo_mal_escrito(self):
        from portal.catequese.utils import ordem_fase

        esperado = ["1ª Fase", "2a Fase", "3ª fase", "4ª Fase", "5ª Fase", "1º Ano de Aprofundamento",
                    "2o ano de aprofundamento", "Pré-catecumenato", "1º Ano de Catecumenato", "2º Ano de Catecumenato",
                    "Iniciacao de Adultos", "Preparação Para Baptismo Adultos", "Preparacao para Crisma - Adultos",
                    "1º Ano de Crisma", "2o ano de crisa", "3º Ano de Crisma", "Fase desconhecida"]
        self.assertEqual(sorted(reversed(esperado), key=ordem_fase), esperado)


class TestMotivosSugeridos(BaseCatequese):
    def test_settings_primeiro_depois_os_mais_usados_sem_repetidos(self):
        from portal.catequese.utils import motivos_sugeridos

        cs = [catecumeno(f"_Teste MS {i}") for i in range(4)]
        t = turma(FASE_A, cs)
        usos = {cs[0].name: "_Teste muito doente", cs[1].name: "_teste MUITO doente ",   # 2× (maiúsculas/espaços)
                cs[2].name: "_Teste uma vez só", cs[3].name: "nunca apareceu"}           # 1× e repetido das Settings
        for nome, m in usos.items():
            frappe.db.set_value("Turma Catecumenos", {"parent": t.name, "catecumeno": nome},
                                {"pre_avaliacao": "Permanece", "motivo_permanencia": m})
        frappe.db.set_single_value("Catequese Settings", "motivos_permanencia", "Nunca apareceu\nIdade")
        frappe.clear_document_cache("Catequese Settings", "Catequese Settings")

        lista = motivos_sugeridos()["Permanece"]
        self.assertEqual(lista[:2], ["Nunca apareceu", "Idade"])                 # Settings primeiro, pela ordem
        self.assertEqual(sum(1 for m in lista if m.lower() == "nunca apareceu"), 1)
        self.assertEqual(sum(1 for m in lista if "muito doente" in m.lower()), 1)   # usado 2×: entra uma vez
        self.assertNotIn("_Teste uma vez só", lista)                              # usado 1×: não entra
        self.assertIn("Desistente", motivos_sugeridos())