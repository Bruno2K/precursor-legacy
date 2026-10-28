'use strict';
const { fail } = require('../../../platform/security');
function required(value, max, label) {
  if (typeof value !== 'string' || !value.trim() || value.trim().length > max)
    throw fail('VALIDATION', label + ': informe até ' + max + ' caracteres.');
  return value.trim();
}
function validate(event, payload) {
  const p = { ...payload };
  if (event === 'del_mailing') p.id = required(p.id, 50, 'Contato da lista');
  if (event === 'upd_theme' && !/^THM-[1-6]$/.test(p.tema || ''))
    throw fail('VALIDATION', 'Selecione uma cor de balão disponível.');
  if (event === 'add_template') {
    p.nome_template = required(p.nome_template, 250, 'Nome do modelo');
    p.texto_template = required(p.texto_template, 16000, 'Mensagem');
    if (p.image_template != null && p.image_template !== '') {
      if (
        typeof p.image_template !== 'string' ||
        p.image_template.length > 500 ||
        !/^https?:\/\//i.test(p.image_template)
      )
        throw fail('VALIDATION', 'Imagem inválida.');
      try {
        new URL(p.image_template);
      } catch (_) {
        throw fail('VALIDATION', 'Imagem inválida.');
      }
    } else p.image_template = null;
  }
  if (event === 'upd_template')
    p.codigo_template = required(p.codigo_template, 250, 'Código do provedor');
  if (['upd_template', 'del_template'].includes(event))
    p.id = required(String(p.id || ''), 250, 'Modelo');
  if (['add_sta', 'upd_sta'].includes(event)) {
    p.descricao = required(p.descricao, 100, 'Descrição do motivo').toLocaleUpperCase('pt-BR');
    if (p.descricao.length > 100 || ![0, 1].includes(p.pedido))
      throw fail('VALIDATION', 'Classificação do motivo inválida.');
  }
  if (['upd_sta', 'del_sta'].includes(event) && !/^[1-9]\d*$/.test(String(p.id || '')))
    throw fail('VALIDATION', 'Motivo inválido.');
  if (event === 'upd_training' && typeof p.bool !== 'boolean')
    throw fail('VALIDATION', 'Selecione o estado do treinamento.');
  return p;
}
module.exports = { validate };
