// Shared app state (signed-in owner, badges) and navigation hooks set by main.js.
export const state = {
  me: null,
  unread: 0,
  pendingPayments: 0,
  go: (path) => {
    location.hash = `#/${path}`;
  },
  signOut: () => {},
  refreshMe: async () => {},
};
