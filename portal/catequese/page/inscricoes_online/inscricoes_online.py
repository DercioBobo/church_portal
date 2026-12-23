"""
Página Recepção de Inscrições: as fichas que as famílias preencheram em /inscricao (ver
catequese/inscricao_online.py), à espera de a coordenação confirmar.

Confirmar = submeter a Inscrição, com as regras de sempre: cria o Catecúmeno, na turma escolhida ou,
sem turma, "à espera de turma" (página Turmas).

Permissões: o Coordenador faz aqui a recepção toda sem precisar de acesso aos DocTypes. Só se mexe em
fichas online ainda em rascunho (_ficha) e nos campos de CAMPOS.
"""

import frappe
from frappe import _
from frappe.utils import cint, today

from portal.catequese.inscricao_online import aberta, idade_em_anos
from portal.catequese.utils import _sem_acentos, ano_inscricoes, definicao, ordenar_fases

CAMPOS = ("nome_completo", "sexo", "data_de_nascimento", "residencia", "comunidade", "encarregado", "contacto",
          "nome_do_pai", "contacto_do_pai", "nome_da_mae", "contacto_da_mae",
          "transferencia", "paroquia_que_frequentava", "fase_que_frequentava",
          "baptismo", "eucaristia", "crisma", "ficha_de_catecumenato", "observacoes")


def _assert_coordenador():
    if not set(frappe.get_roles()) & {"System Manager", "Coordenador Catequese"}:
        frappe.throw(_("Sem permissão"), frappe.PermissionError)


@frappe.whitelist()
def get_dados():
    _assert_coordenador()
    ano = ano_inscricoes()
    fichas = frappe.get_all(
        "Inscricao", filters={"online": 1, "docstatus": 0},
        fields=["name", "creation", "ano_lectivo", "idade", "fase", "turma", *CAMPOS],
        order_by="creation desc, name desc", limit_page_length=0)
    _marcar_repetidos(fichas)

    turmas = frappe.get_all("Turma", filters={"status": "Activo", "ano_lectivo": ano},
                            fields=["name", "fase", "dia", "hora", "local"], order_by="name asc", limit_page_length=0)
    if turmas:
        total = dict(frappe.db.sql("""
            SELECT parent, COUNT(*) FROM `tabTurma Catecumenos`
            WHERE parenttype = 'Turma' AND estado IN ('Activo', 'Pendente') AND parent IN %s
            GROUP BY parent""", (tuple(t.name for t in turmas),)))
        for t in turmas:
            t.total = total.get(t.name, 0)
    return {
        "aberta": aberta(),
        "mensagem": definicao("inscricao_online_mensagem"),
        "ano": ano,
        "fichas": fichas,
        "turmas": turmas,
        "fases": ordenar_fases(frappe.get_all("Fase", pluck="name")),
        "confirmadas_hoje": frappe.db.count("Inscricao", {"online": 1, "docstatus": 1, "modified": [">=", today()]}),
    }


def _chaves(nome):
    partes = _sem_acentos(nome).split()
    return " ".join(partes), (partes[0], partes[-1]) if partes else ("", "")


def _marcar_repetidos(fichas):
    """Quem já existe com o mesmo nome (sem ligar a acentos), ou com o mesmo dia de nascimento e o
    mesmo primeiro nome ou apelido. `igual`: nome exactamente igual — assim não se pode confirmar."""
    if not fichas:
        return
    existentes = [(c, *_chaves(c.name)) for c in frappe.get_all(
        "Catecumeno", fields=["name", "data_de_nascimento", "status", "fase", "turma"], limit_page_length=0)]
    outras = [(f, *_chaves(f.nome_completo)) for f in fichas]
    for f, inteiro, (primeiro, ultimo) in outras:
        def parece(outro_inteiro, outro, nascimento):
            if inteiro == outro_inteiro:
                return True
            mesmo_dia = f.data_de_nascimento and str(nascimento or "") == str(f.data_de_nascimento)
            return bool(mesmo_dia and (primeiro == outro[0] or ultimo == outro[1]))

        f.repetidos = [
            {"nome": c.name, "igual": c.name.strip().lower() == f.nome_completo.strip().lower(),
             "nota": " · ".join(x for x in (c.status, c.turma or c.fase) if x)}
            for c, i, k in existentes if parece(i, k, c.data_de_nascimento)]
        f.repetidos += [
            {"ficha": o.name, "nome": o.nome_completo, "igual": False, "nota": o.name}
            for o, i, k in outras if o is not f and parece(i, k, o.data_de_nascimento)]


@frappe.whitelist()
def get_qr(url):
    """O código QR (SVG) da página pública. O endereço vem do browser: é o que a pessoa está a usar."""
    import io

    import pyqrcode   # já vem com o Frappe (autenticação em dois passos)

    _assert_coordenador()
    f = io.BytesIO()
    pyqrcode.create(str(url)[:300]).svg(f, scale=8, module_color="#1a3a5c", background="#ffffff", quiet_zone=2,
                                        xmldecl=False, omithw=True)
    return f.getvalue().decode()


@frappe.whitelist()
def definir(aberta=None, mensagem=None):
    _assert_coordenador()
    if aberta is not None:
        frappe.db.set_single_value("Catequese Settings", "inscricao_online_aberta", cint(aberta))
    if mensagem is not None:
        frappe.db.set_single_value("Catequese Settings", "inscricao_online_mensagem", mensagem)
    frappe.clear_document_cache("Catequese Settings", "Catequese Settings")
    return get_dados()


def _ficha(nome):
    """Uma ficha online por confirmar (e só essas), já com a permissão da página."""
    _assert_coordenador()
    doc = frappe.get_doc("Inscricao", nome)
    if not cint(doc.online) or doc.docstatus != 0:
        frappe.throw(_("Esta ficha já foi tratada. Recarregue a página."))
    doc.flags.ignore_permissions = True
    return doc


@frappe.whitelist()
def guardar(nome, valores):
    """Corrigir o que a família escreveu."""
    doc = _ficha(nome)
    valores = frappe.parse_json(valores) or {}
    for campo in CAMPOS:
        if campo in valores:
            doc.set(campo, valores[campo])
    doc.nova_inscricao = 0 if cint(doc.transferencia) else 1
    if doc.data_de_nascimento:
        doc.idade = idade_em_anos(doc.data_de_nascimento)
    doc.flags.ignore_mandatory = True   # a fase escolhe-se ao confirmar
    doc.save()
    return get_dados()


@frappe.whitelist()
def confirmar(nome, fase, turma=None):
    doc = _ficha(nome)
    if not fase:
        frappe.throw(_("Escolha a fase."))
    doc.fase = fase
    doc.turma = turma or None
    doc.submit()
    frappe.clear_messages()   # a página mostra o seu próprio aviso
    return get_dados()


@frappe.whitelist()
def recusar(nome):
    _ficha(nome)
    frappe.delete_doc("Inscricao", nome, ignore_permissions=True)
    return get_dados()
