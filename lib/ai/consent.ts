export function uploadConsent(requested: boolean, tripDefault: boolean, explicitChoice = false) {
  return requested && (tripDefault || explicitChoice);
}
