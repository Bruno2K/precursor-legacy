'use strict';

const clinic = 'Clínica Odontológica Ipê de Papel';

const team = {
  manager: 'Cecília Vale de Vidro',
  receptionA: 'Lívia Prado de Giz',
  receptionB: 'Caio Bento de Linho',
  agendaDentists: ['Dra. Violeta Ninho de Giz', 'Dr. Artur Ponte de Tinta'],
  dentists: ['Dra. Elisa Campo de Seda', 'Dr. Nilo Vento de Barro', 'Dra. Íris Lago de Tinta'],
};

const localQueueNames = [
  'Daniel Folha de Linho',
  'Lara Bosque de Giz',
  'Mateus Rio de Vidro',
  'Nina Campo de Seda',
  'Eva Prado de Argila',
  'Samuel Pétala de Tinta',
  'Bruna Lago de Papel',
  'Ivo Ponte de Lume',
  'Célia Vila de Sal',
  'Noé Brisa de Barro',
  'Alice Fonte de Linho',
  'Raul Pomar de Nuvem',
];

// The ordinal belongs to the fixture slot. Names are presentation data only.
const givenNames = [
  'Helena',
  'Miguel',
  'Olívia',
  'Ravi',
  'Cora',
  'Davi',
  'Maíra',
  'Ian',
  'Luna',
  'Tomás',
  'Sofia',
  'Vicente',
];
const surnames = [
  'Lago de Lume',
  'Pomar de Giz',
  'Ramos de Seda',
  'Vila de Barro',
  'Vale de Sal',
  'Ponte de Linho',
  'Campo de Nuvem',
  'Fonte de Papel',
  'Serra de Vidro',
  'Brisa de Tinta',
];

function patientName(index) {
  const group = Math.floor(index / givenNames.length);
  return givenNames[index % givenNames.length] + ' ' + surnames[(index + group) % surnames.length];
}

module.exports = { clinic, team, localQueueNames, patientName };
