/**
 * Molar gas constant in kJ/(mol K). This is `scipy.constants.R / 1000`, the value alchemlyb uses
 * for every engine (GROMACS itself uses 8.3144621e-3; the relative difference is 6e-8).
 */
export const R_KJ_PER_MOL_K = 0.00831446261815324;

/** kJ to kcal: 1 / 4.184 (thermochemical calorie), as `scipy.constants.calorie`. */
export const KJ_TO_KCAL = 1 / 4.184;

export type EnergyUnit = "kT" | "kJ/mol" | "kcal/mol";

/** 1 / kT in mol/kJ at a temperature in K. */
export function beta(temperatureK: number): number {
  if (!(temperatureK > 0) || !Number.isFinite(temperatureK)) throw new Error(`Temperature must be a positive number of kelvin, got ${temperatureK}.`);
  return 1 / (R_KJ_PER_MOL_K * temperatureK);
}

/** Factor that turns a reduced energy (units of kT at `temperatureK`, in K) into `unit`. */
export function kTTo(unit: EnergyUnit, temperatureK: number): number {
  if (unit === "kT") return 1;
  if (!(temperatureK > 0) || !Number.isFinite(temperatureK)) throw new Error(`Temperature must be a positive number of kelvin, got ${temperatureK}.`);
  const kJ = R_KJ_PER_MOL_K * temperatureK;
  return unit === "kJ/mol" ? kJ : kJ * KJ_TO_KCAL;
}
