from portal.patches.v1_0 import portal_publico_opcoes


def execute():
    """Visto novo "Mostrar aniversários no portal": fica marcado (os aniversários continuam visíveis)."""
    portal_publico_opcoes.execute()
