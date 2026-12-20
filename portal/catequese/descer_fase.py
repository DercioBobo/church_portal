"""
Quem não recebe o sacramento da sua fase desce para a fase indicada em Fase → "Se não receber o
sacramento → fase" e continua a catequese com esse grupo, para o receber com ele no ano seguinte.

Exemplos (fixtures das fases):
- 5ª Fase (Baptismo): os baptizados vão para o 1º Ano de Aprofundamento; quem não é baptizado vai
  para a 4ª Fase (pelo botão na Preparação). No apuramento da 4ª Fase transita para a 5ª com os colegas.
- 3º Ano de Crisma: quem não é crismado vai logo para o 2º Ano de Crisma e no apuramento transita
  outra vez para o 3º (não fica em casa à espera do ano seguinte).
- 1º Ano de Aprofundamento (Eucaristia): no apuramento do fim do ano, quem não recebeu a Eucaristia
  vai para a 5ª Fase do ano seguinte; quando os colegas da 5ª forem baptizados passa com eles para
  o 1º Ano de Aprofundamento (já é baptizado).

Quando muda:
- Crisma: ao submeter a Preparação (normal; não nas extraordinárias nem na 2ª oportunidade).
- Baptismo: quando a coordenação carrega no botão "Passar quem não foi baptizado para a fase
  anterior" na Preparação submetida.
- Eucaristia: no apuramento da fase, quem ainda não a recebeu (SACRAMENTOS_NO_APURAMENTO).

Quem desce fica marcado na turma nova com "Transita automaticamente" (e a Pauta já diz Transita):
no apuramento transita sempre, seja qual for a pauta.
"""

import frappe

CAMPO_SACRAMENTO = {"Baptismo": "baptismo", "Eucaristia": "eucaristia", "Crisma": "crisma"}
ESTADOS_FORA = ("inactivo", "inativo", "desistente")


def regra_da_fase(fase):
    """(sacramento, fase de destino) se a fase é de sacramento e tem "Se não receber"; senão (None, None)."""
    if not fase:
        return None, None
    f = frappe.db.get_value("Fase", fase, ["fase_de_sacramento", "sacramento", "fase_se_nao_receber"], as_dict=True)
    if f and f.fase_de_sacramento and f.sacramento in CAMPO_SACRAMENTO and f.fase_se_nao_receber:
        return f.sacramento, f.fase_se_nao_receber
    return None, None


# No apuramento só desce quem não recebeu a Eucaristia (vai para a 5ª Fase do ano seguinte; quando
# os colegas forem baptizados passa com eles para o 1º Ano de Aprofundamento). No Baptismo e no Crisma a descida é durante o ano (botão /
# submeter): quem chega ao apuramento ainda sem o sacramento segue a pauta — "Permanece" repete a
# fase no ano seguinte, que é onde os colegas da fase de baixo vão estar.
SACRAMENTOS_NO_APURAMENTO = ("Eucaristia",)


def regra_do_apuramento(fase):
    sacramento, destino = regra_da_fase(fase)
    if sacramento in SACRAMENTOS_NO_APURAMENTO:
        return sacramento, destino
    return None, None


def sem_sacramento(nomes, sacramento):
    """Dos catecúmenos `nomes`, os que não têm o `sacramento` assinalado."""
    campo = CAMPO_SACRAMENTO.get(sacramento)
    nomes = [n for n in nomes if n]
    if not campo or not nomes:
        return set()
    return set(frappe.get_all("Catecumeno", filters={"name": ["in", nomes], campo: ["!=", 1]}, pluck="name"))


def transitam_automaticamente(turmas):
    """Catecúmenos marcados "Transita automaticamente" nas listas destas turmas."""
    turmas = [t for t in turmas if t]
    if not turmas:
        return set()
    return set(frappe.get_all("Turma Catecumenos", filters={
        "parent": ["in", turmas], "parenttype": "Turma", "transita_automatico": 1}, pluck="catecumeno"))


def nota(sacramento, ano):
    artigo = "a" if sacramento == "Eucaristia" else "o"
    return f"Não recebeu {artigo} {sacramento} em {ano}: transita automaticamente no apuramento."


def linha_extra(sacramento, ano):
    """Campos da linha da turma para quem desce."""
    return {"transita_automatico": 1, "pre_avaliacao": "Transita", "observacoes": nota(sacramento, ano)}


def _activos(turma_doc):
    return sum(1 for r in turma_doc.lista_catecumenos if (r.estado or "").lower() not in ESTADOS_FORA)


def descer(catecumenos, fase_destino, ano, sacramento):
    """Passa já os `catecumenos` (nomes) para turmas activas da `fase_destino` no `ano` (a que tiver
    menos catecúmenos de cada vez). Sai da lista da turma antiga (que fecha se ficar sem ninguém).
    Devolve (movidos, sem_turma): sem turma activa dessa fase no ano, não se mexe."""
    turmas = frappe.get_all("Turma", filters={"fase": fase_destino, "ano_lectivo": ano, "status": "Activo"},
                            pluck="name", order_by="name asc")
    if not turmas or not catecumenos:
        return [], list(catecumenos)

    destinos = {n: frappe.get_doc("Turma", n) for n in turmas}
    totais = {n: _activos(d) for n, d in destinos.items()}
    antigas = {}
    movidos = []
    mudadas = set()

    for nome in catecumenos:
        c = frappe.get_doc("Catecumeno", nome)
        if c.turma and c.turma not in destinos and frappe.db.exists("Turma", c.turma):
            antigas.setdefault(c.turma, []).append(nome)
        alvo = min(turmas, key=lambda n: (totais[n], n))
        d = destinos[alvo]
        if not any(r.catecumeno == nome for r in d.lista_catecumenos):
            d.append("lista_catecumenos", dict({
                "catecumeno": nome, "estado": "Activo", "fase": fase_destino, "turma": alvo,
                "idade": c.idade, "data_de_nascimento": c.data_de_nascimento, "sexo": c.sexo,
                "encarregado": c.encarregado, "contacto": c.contacto,
            }, **linha_extra(sacramento, ano)))
            totais[alvo] += 1
            mudadas.add(alvo)
        movidos.append((nome, alvo))

    for nome_antiga, nomes in antigas.items():
        antiga = frappe.get_doc("Turma", nome_antiga)
        antiga.lista_catecumenos = [r for r in antiga.lista_catecumenos if r.catecumeno not in nomes]
        if not _activos(antiga):
            antiga.status = "Inactivo"
        antiga.save(ignore_permissions=True)

    for n in mudadas:
        destinos[n].save(ignore_permissions=True)
    for nome, alvo in movidos:
        frappe.db.set_value("Catecumeno", nome, {"turma": alvo, "fase": fase_destino, "status": "Activo"})

    return movidos, []
