// Field attributes for every action request field, spread onto the
// <input> / <textarea> that feeds that field (name, required, length
// and number bounds). Generated from the same Zod request schemas the
// server enforces, using the SDK's describeRequest logic, so the page
// and the server cannot disagree about a field's limits. This replaces
// the `@hatch/space-sdk/fields` macro import in App.tsx; the values are
// static data, no SDK needed at runtime.

export type FieldProps = {
  name: string;
  required?: boolean;
  minLength?: number;
  maxLength?: number;
  min?: number;
  max?: number;
  step?: number | "any";
  type?: "email" | "url" | "number";
};

export type ActionFieldMap = Record<string, Record<string, FieldProps>>;

export const FIELDS = 
{
  "getProfile": {},
  "saveProfile": {
    "displayName": {
      "name": "displayName",
      "minLength": 1,
      "required": true,
      "maxLength": 40
    },
    "handle": {
      "name": "handle",
      "maxLength": 30
    },
    "avatarStyle": {
      "name": "avatarStyle"
    },
    "avatarGender": {
      "name": "avatarGender"
    },
    "avatarHue": {
      "name": "avatarHue",
      "type": "number",
      "step": 1,
      "required": true,
      "min": 0,
      "max": 360
    },
    "frame": {
      "name": "frame"
    },
    "showOnMap": {
      "name": "showOnMap"
    },
    "showInChat": {
      "name": "showInChat"
    },
    "avatarImageDataBase64": {
      "name": "avatarImageDataBase64",
      "maxLength": 2800000
    },
    "avatarImageMimeType": {
      "name": "avatarImageMimeType",
      "maxLength": 40
    }
  },
  "listEvents": {},
  "createEvent": {
    "title": {
      "name": "title",
      "minLength": 1,
      "required": true,
      "maxLength": 80
    },
    "description": {
      "name": "description",
      "maxLength": 500
    },
    "cover": {
      "name": "cover"
    },
    "category": {
      "name": "category"
    },
    "startsAt": {
      "name": "startsAt",
      "minLength": 1,
      "required": true
    },
    "timezone": {
      "name": "timezone",
      "maxLength": 60
    },
    "venueName": {
      "name": "venueName",
      "minLength": 1,
      "required": true,
      "maxLength": 80
    },
    "address": {
      "name": "address",
      "maxLength": 120
    },
    "locality": {
      "name": "locality",
      "maxLength": 60
    },
    "lat": {
      "name": "lat",
      "type": "number",
      "step": "any",
      "min": -90,
      "max": 90
    },
    "lng": {
      "name": "lng",
      "type": "number",
      "step": "any",
      "min": -180,
      "max": 180
    },
    "entrance": {
      "name": "entrance",
      "maxLength": 120
    },
    "zone": {
      "name": "zone",
      "maxLength": 120
    },
    "capacity": {
      "name": "capacity",
      "type": "number",
      "step": 1,
      "required": true,
      "min": 1,
      "max": 100000
    },
    "organiserName": {
      "name": "organiserName",
      "minLength": 1,
      "required": true,
      "maxLength": 60
    },
    "venuePartner": {
      "name": "venuePartner",
      "maxLength": 60
    },
    "organiserBps": {
      "name": "organiserBps",
      "type": "number",
      "step": 1,
      "required": true,
      "min": 0,
      "max": 10000
    },
    "refundCutoffHours": {
      "name": "refundCutoffHours",
      "type": "number",
      "step": 1,
      "required": true,
      "min": 0,
      "max": 720
    },
    "types": {
      "name": {
        "name": "name",
        "minLength": 1,
        "maxLength": 40
      },
      "priceTari": {
        "name": "priceTari",
        "type": "number",
        "step": "any",
        "min": 0,
        "max": 1000000
      },
      "fiatLabel": {
        "name": "fiatLabel",
        "maxLength": 20
      },
      "quantity": {
        "name": "quantity",
        "type": "number",
        "step": 1,
        "min": 1,
        "max": 100000
      }
    }
  },
  "setEventStatus": {
    "eventId": {
      "name": "eventId",
      "type": "number",
      "step": 1,
      "required": true,
      "min": 1
    },
    "status": {
      "name": "status"
    }
  },
  "buyTicket": {
    "ticketTypeId": {
      "name": "ticketTypeId",
      "type": "number",
      "step": 1,
      "required": true,
      "min": 1
    },
    "holderName": {
      "name": "holderName",
      "minLength": 1,
      "required": true,
      "maxLength": 40
    },
    "buyerAccountId": {
      "name": "buyerAccountId",
      "type": "number",
      "step": 1,
      "min": 1
    },
    "txId": {
      "name": "txId",
      "maxLength": 120
    },
    "network": {
      "name": "network",
      "maxLength": 40
    }
  },
  "createClaimLink": {
    "ticketTypeId": {
      "name": "ticketTypeId",
      "type": "number",
      "step": 1,
      "required": true,
      "min": 1
    }
  },
  "claimTicket": {
    "claimCode": {
      "name": "claimCode",
      "minLength": 4,
      "required": true,
      "maxLength": 40
    },
    "holderName": {
      "name": "holderName",
      "minLength": 1,
      "required": true,
      "maxLength": 40
    }
  },
  "listClaimLinks": {
    "eventId": {
      "name": "eventId",
      "type": "number",
      "step": 1,
      "required": true,
      "min": 1
    }
  },
  "listMyTickets": {},
  "refundTicket": {
    "ticketId": {
      "name": "ticketId",
      "type": "number",
      "step": 1,
      "required": true,
      "min": 1
    }
  },
  "resellTicket": {
    "ticketId": {
      "name": "ticketId",
      "type": "number",
      "step": 1,
      "required": true,
      "min": 1
    },
    "priceTari": {
      "name": "priceTari",
      "type": "number",
      "step": "any",
      "required": true,
      "min": 0,
      "max": 1000000
    },
    "newHolderName": {
      "name": "newHolderName",
      "minLength": 1,
      "required": true,
      "maxLength": 40
    }
  },
  "createResaleListing": {
    "ticketId": {
      "name": "ticketId",
      "type": "number",
      "step": 1,
      "required": true,
      "min": 1
    },
    "priceTari": {
      "name": "priceTari",
      "type": "number",
      "step": "any",
      "required": true,
      "min": 0,
      "max": 1000000
    }
  },
  "listResaleMarket": {},
  "buyResaleListing": {
    "listingId": {
      "name": "listingId",
      "type": "number",
      "step": 1,
      "required": true,
      "min": 1
    },
    "buyerName": {
      "name": "buyerName",
      "minLength": 1,
      "required": true,
      "maxLength": 40
    }
  },
  "cancelResaleListing": {
    "listingId": {
      "name": "listingId",
      "type": "number",
      "step": 1,
      "required": true,
      "min": 1
    }
  },
  "checkIn": {
    "eventId": {
      "name": "eventId",
      "type": "number",
      "step": 1,
      "required": true,
      "min": 1
    },
    "ticketCode": {
      "name": "ticketCode",
      "minLength": 4,
      "required": true,
      "maxLength": 40
    },
    "offline": {
      "name": "offline"
    }
  },
  "syncOfflineQueue": {
    "eventId": {
      "name": "eventId",
      "type": "number",
      "step": 1,
      "required": true,
      "min": 1
    }
  },
  "listOfflineQueue": {
    "eventId": {
      "name": "eventId",
      "type": "number",
      "step": 1,
      "required": true,
      "min": 1
    }
  },
  "listCollectibles": {},
  "getGameProgress": {},
  "claimQuestReward": {
    "questId": {
      "name": "questId",
      "minLength": 1,
      "required": true,
      "maxLength": 40
    }
  },
  "getSoonStatus": {},
  "claimSoonCollectible": {},
  "listFriends": {},
  "addFriend": {
    "name": {
      "name": "name",
      "minLength": 1,
      "required": true,
      "maxLength": 40
    },
    "handle": {
      "name": "handle",
      "maxLength": 30
    },
    "avatarStyle": {
      "name": "avatarStyle"
    },
    "avatarGender": {
      "name": "avatarGender"
    },
    "avatarHue": {
      "name": "avatarHue",
      "type": "number",
      "step": 1,
      "required": true,
      "min": 0,
      "max": 360
    },
    "status": {
      "name": "status"
    },
    "showOnMap": {
      "name": "showOnMap"
    },
    "avatarImageDataBase64": {
      "name": "avatarImageDataBase64",
      "maxLength": 2800000
    },
    "avatarImageMimeType": {
      "name": "avatarImageMimeType",
      "maxLength": 40
    }
  },
  "updateFriend": {
    "friendId": {
      "name": "friendId",
      "type": "number",
      "step": 1,
      "required": true,
      "min": 1
    },
    "action": {
      "name": "action"
    }
  },
  "listGoing": {
    "eventId": {
      "name": "eventId",
      "type": "number",
      "step": 1,
      "required": true,
      "min": 1
    }
  },
  "setGoing": {
    "eventId": {
      "name": "eventId",
      "type": "number",
      "step": 1,
      "required": true,
      "min": 1
    },
    "friendId": {
      "name": "friendId",
      "type": "number",
      "step": 1,
      "min": 1
    },
    "isSelf": {
      "name": "isSelf"
    },
    "going": {
      "name": "going"
    }
  },
  "chatAccess": {
    "eventId": {
      "name": "eventId",
      "type": "number",
      "step": 1,
      "required": true,
      "min": 1
    }
  },
  "listMessages": {
    "eventId": {
      "name": "eventId",
      "type": "number",
      "step": 1,
      "required": true,
      "min": 1
    }
  },
  "postMessage": {
    "eventId": {
      "name": "eventId",
      "type": "number",
      "step": 1,
      "required": true,
      "min": 1
    },
    "body": {
      "name": "body",
      "minLength": 1,
      "required": true,
      "maxLength": 500
    },
    "kind": {
      "name": "kind"
    },
    "asOrganiser": {
      "name": "asOrganiser"
    }
  },
  "createSplit": {
    "eventId": {
      "name": "eventId",
      "type": "number",
      "step": 1,
      "required": true,
      "min": 1
    },
    "ticketTypeId": {
      "name": "ticketTypeId",
      "type": "number",
      "step": 1,
      "required": true,
      "min": 1
    },
    "title": {
      "name": "title",
      "maxLength": 60
    },
    "quantity": {
      "name": "quantity",
      "type": "number",
      "step": 1,
      "required": true,
      "min": 1,
      "max": 20
    },
    "payerNames": {
      "name": "payerNames",
      "minLength": 1,
      "maxLength": 40
    },
    "expiresInHours": {
      "name": "expiresInHours",
      "type": "number",
      "step": 1,
      "min": 1,
      "max": 720
    }
  },
  "listSplits": {
    "eventId": {
      "name": "eventId",
      "type": "number",
      "step": 1,
      "required": true,
      "min": 1
    }
  },
  "payShare": {
    "shareId": {
      "name": "shareId",
      "type": "number",
      "step": 1,
      "required": true,
      "min": 1
    }
  },
  "organiserStats": {
    "eventId": {
      "name": "eventId",
      "type": "number",
      "step": 1,
      "required": true,
      "min": 1
    }
  },
  "getDeFiOverview": {},
  "listChecklist": {},
  "setChecklistItem": {
    "itemKey": {
      "name": "itemKey",
      "minLength": 1,
      "required": true,
      "maxLength": 40
    },
    "label": {
      "name": "label",
      "minLength": 1,
      "required": true,
      "maxLength": 120
    },
    "done": {
      "name": "done"
    },
    "note": {
      "name": "note",
      "maxLength": 300
    }
  },
  "getIndexerStatus": {},
  "lookupSubstate": {
    "network": {
      "name": "network"
    },
    "substateId": {
      "name": "substateId",
      "minLength": 3,
      "required": true,
      "maxLength": 220
    }
  },
  "lookupTemplate": {
    "network": {
      "name": "network"
    },
    "templateAddress": {
      "name": "templateAddress",
      "minLength": 3,
      "required": true,
      "maxLength": 220
    }
  },
  "lookupTransaction": {
    "network": {
      "name": "network"
    },
    "transactionId": {
      "name": "transactionId",
      "minLength": 3,
      "required": true,
      "maxLength": 220
    }
  },
  "requestEmailCode": {
    "email": {
      "name": "email",
      "maxLength": 120,
      "type": "email",
      "required": true
    }
  },
  "fetchPendingEmailCode": {
    "email": {
      "name": "email",
      "maxLength": 120,
      "type": "email",
      "required": true
    }
  },
  "verifyEmailCode": {
    "email": {
      "name": "email",
      "maxLength": 120,
      "type": "email",
      "required": true
    },
    "code": {
      "name": "code"
    }
  },
  "signUp": {
    "displayName": {
      "name": "displayName",
      "minLength": 1,
      "required": true,
      "maxLength": 40
    },
    "handle": {
      "name": "handle",
      "minLength": 2,
      "required": true,
      "maxLength": 30
    },
    "email": {
      "name": "email",
      "maxLength": 120,
      "type": "email",
      "required": true
    },
    "pin": {
      "name": "pin"
    },
    "avatarStyle": {
      "name": "avatarStyle"
    },
    "avatarGender": {
      "name": "avatarGender"
    },
    "avatarHue": {
      "name": "avatarHue",
      "type": "number",
      "step": 1,
      "required": true,
      "min": 0,
      "max": 360
    },
    "walletAddress": {
      "name": "walletAddress",
      "maxLength": 220
    },
    "avatarImageDataBase64": {
      "name": "avatarImageDataBase64",
      "maxLength": 2800000
    },
    "avatarImageMimeType": {
      "name": "avatarImageMimeType",
      "maxLength": 40
    }
  },
  "signUpWithWallet": {
    "displayName": {
      "name": "displayName",
      "minLength": 1,
      "required": true,
      "maxLength": 40
    },
    "handle": {
      "name": "handle",
      "minLength": 2,
      "required": true,
      "maxLength": 30
    },
    "pin": {
      "name": "pin"
    },
    "walletAddress": {
      "name": "walletAddress",
      "minLength": 8,
      "required": true,
      "maxLength": 220
    },
    "network": {
      "name": "network",
      "maxLength": 40
    },
    "avatarStyle": {
      "name": "avatarStyle"
    },
    "avatarGender": {
      "name": "avatarGender"
    },
    "avatarHue": {
      "name": "avatarHue",
      "type": "number",
      "step": 1,
      "required": true,
      "min": 0,
      "max": 360
    },
    "avatarImageDataBase64": {
      "name": "avatarImageDataBase64",
      "maxLength": 2800000
    },
    "avatarImageMimeType": {
      "name": "avatarImageMimeType",
      "maxLength": 40
    }
  },
  "signInByHandle": {
    "handle": {
      "name": "handle",
      "minLength": 2,
      "required": true,
      "maxLength": 30
    },
    "pin": {
      "name": "pin"
    }
  },
  "signInWithWallet": {
    "walletAddress": {
      "name": "walletAddress",
      "minLength": 8,
      "required": true,
      "maxLength": 220
    }
  },
  "connectWallet": {
    "accountId": {
      "name": "accountId",
      "type": "number",
      "step": 1,
      "required": true,
      "min": 1
    },
    "walletAddress": {
      "name": "walletAddress",
      "minLength": 8,
      "required": true,
      "maxLength": 220
    },
    "network": {
      "name": "network",
      "maxLength": 40
    }
  },
  "disconnectWallet": {
    "accountId": {
      "name": "accountId",
      "type": "number",
      "step": 1,
      "required": true,
      "min": 1
    }
  },
  "signOut": {},
  "deleteAccount": {},
  "listMembers": {},
  "getHealth": {},
  "getLiveFeed": {},
  "getTariConfig": {},
  "saveTariConfig": {
    "network": {
      "name": "network"
    },
    "templateAddress": {
      "name": "templateAddress",
      "maxLength": 220
    },
    "componentAddress": {
      "name": "componentAddress",
      "maxLength": 220
    },
    "tariPaymentAddress": {
      "name": "tariPaymentAddress",
      "maxLength": 220
    },
    "codeUrl": {
      "name": "codeUrl",
      "maxLength": 500
    },
    "appUrl": {
      "name": "appUrl",
      "maxLength": 500
    },
    "description": {
      "name": "description",
      "maxLength": 1200
    },
    "announcementUrl": {
      "name": "announcementUrl",
      "maxLength": 500
    },
    "announcementPlatform": {
      "name": "announcementPlatform"
    },
    "licence": {
      "name": "licence",
      "minLength": 1,
      "required": true,
      "maxLength": 60
    }
  },
  "listReferenceEvents": {},
  "importReferenceEvents": {}
} as const;
