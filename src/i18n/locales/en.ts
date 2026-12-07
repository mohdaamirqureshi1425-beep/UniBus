export interface TranslationCatalog {
  common: {
    appName: string;
    signOut: string;
    refresh: string;
    loading: string;
    timezoneIst: string;
  };
  offline: {
    banner: string;
    reconnected: string;
    actionDisabled: string;
  };
  pwa: {
    installApp: string;
    addToHome: string;
    iosModalTitle: string;
    iosModalBody: string;
    close: string;
  };
  empty: {
    studentNoTripsTitle: string;
    studentNoTripsNoRouteDesc: string;
    studentNoTripsDefaultDesc: string;
    studentOpenPreferences: string;
    parentNoKidsTitle: string;
    parentNoKidsDesc: string;
    parentOpenOnboarding: string;
    parentNoTripsTitle: string;
    parentNoTripsDesc: string;
    parentNoHistoryTitle: string;
    parentNoHistoryDesc: string;
    driverNoTripsTitle: string;
    driverNoTripsDesc: string;
    notificationsEmptyTitle: string;
    notificationsEmptyDesc: string;
  };
  nav: {
    myPortal: string;
    alertsPush: string;
    myOnboarding: string;
    fleetMap: string;
    sosBroadcasts: string;
    docReminders: string;
    reports: string;
    approvals: string;
    routesStops: string;
    busesQr: string;
    schedulesTrips: string;
    csvImport: string;
  };
}

/**
 * Default English (en) locale catalog for HydUni Bus.
 * Future locales ('te', 'hi') should implement TranslationCatalog for compile-time key parity.
 */
export const enCatalog: TranslationCatalog = {
  common: {
    appName: 'HydUni Bus',
    signOut: 'Sign Out',
    refresh: 'Refresh',
    loading: 'Loading HydUni Bus session...',
    timezoneIst: 'IST (Asia/Kolkata)',
  },
  offline: {
    banner: 'You are offline — showing last synced bus status. Actions resume once reconnected.',
    reconnected: 'Back online — live bus updates resumed.',
    actionDisabled: 'Unavailable while offline. Reconnect to send updates.',
  },
  pwa: {
    installApp: 'Install App',
    addToHome: 'Add to Home',
    iosModalTitle: 'Install on iPhone / iPad',
    iosModalBody: 'Tap Share in Safari, then choose Add to Home Screen.',
    close: 'Close',
  },
  empty: {
    studentNoTripsTitle: 'No Active or Scheduled Trips Today',
    studentNoTripsNoRouteDesc:
      'No bus route has been assigned to your pass yet. Select a Favorite Route in Preferences or contact your college Transport Admin.',
    studentNoTripsDefaultDesc:
      'No trips are scheduled on your route yet for today. Check back closer to departure time.',
    studentOpenPreferences: 'Open Preferences',
    parentNoKidsTitle: 'No Verified Student Links Yet',
    parentNoKidsDesc:
      'Link your child using My Onboarding with their college roll number or phone. Live bus tracking and boarding updates appear once approved by Admin.',
    parentOpenOnboarding: 'Go to My Onboarding',
    parentNoTripsTitle: 'No Trips Scheduled Today',
    parentNoTripsDesc:
      'No active or scheduled bus trips were found today for your linked students.',
    parentNoHistoryTitle: 'No Boarding Records Found',
    parentNoHistoryDesc:
      'No boarding scans or absence records were logged during this time window.',
    driverNoTripsTitle: 'No Duty Trips Assigned',
    driverNoTripsDesc:
      'No trips are assigned to you for {{serviceDate}}. Ask your college Transport Admin to generate daily trips from schedules.',
    notificationsEmptyTitle: 'No Notifications Yet',
    notificationsEmptyDesc:
      'Push alerts for departures, delays, boarding confirmations, and SOS notices will appear here.',
  },
  nav: {
    myPortal: 'My Portal',
    alertsPush: 'Alerts & Push',
    myOnboarding: 'My Onboarding',
    fleetMap: 'Fleet Map',
    sosBroadcasts: 'SOS & Broadcasts',
    docReminders: 'Doc Reminders',
    reports: 'Reports',
    approvals: 'Approvals',
    routesStops: 'Routes & Stops',
    busesQr: 'Buses & QR',
    schedulesTrips: 'Schedules & Trips',
    csvImport: 'CSV Import',
  },
};
