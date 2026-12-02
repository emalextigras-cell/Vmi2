/** Validateurs numériques communs aux analyses métier. */
export const assertPositiveInteger = (name, value) => {
  if (!Number.isSafeInteger(value) || value < 1) {
    throw new RangeError(name + ' doit être un entier supérieur ou égal à 1.');
  }
};

export const assertPositiveFinite = (name, value) => {
  if (!Number.isFinite(value) || value <= 0) {
    throw new RangeError(name + ' doit être un nombre fini strictement positif.');
  }
};

export const assertNonNegativeFinite = (name, value) => {
  if (!Number.isFinite(value) || value < 0) {
    throw new RangeError(name + ' doit être un nombre fini positif ou nul.');
  }
};

export const assertNonNegativeInteger = (name, value) => {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new RangeError(name + ' doit être un entier sûr positif ou nul.');
  }
};
