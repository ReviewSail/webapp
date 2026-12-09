/** Leaves the app for a payment page. Its own module, so tests can stand in for it. */
export const leaveForCheckout = (url: string): void => {
  window.location.href = url;
};
