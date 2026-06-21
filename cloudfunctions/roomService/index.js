const cloud = require("wx-server-sdk");

cloud.init({
  env: cloud.DYNAMIC_CURRENT_ENV,
});

const db = cloud.database();
const _ = db.command;

const ROOM_STATUS = {
  WAITING: "waiting",
  PLAYING: "playing",
  SETTLED: "settled",
};

const REQUEST_STATUS = {
  PENDING: "pending",
  APPROVED: "approved",
  REJECTED: "rejected",
};

const PLAYER_STATUS = {
  ACTIVE: "active",
  CHECKED: "checked",
  FOLDED: "folded",
  ALL_IN: "all_in",
};

function assertPositiveScore(value, fieldName) {
  const score = Number(value);
  if (!Number.isFinite(score) || score <= 0) {
    throw new Error(`${fieldName || "score"} must be greater than 0`);
  }
  return Math.floor(score);
}

function normalizeProfile(event) {
  return {
    nickname: String(event.nickname || "记分玩家").slice(0, 24),
    avatar_url: String(event.avatar_url || event.avatarUrl || ""),
  };
}

function createRoomCode() {
  return String(Math.floor(100000 + Math.random() * 900000));
}

async function createUniqueRoomCode() {
  for (let i = 0; i < 8; i += 1) {
    const roomCode = createRoomCode();
    const exist = await db
      .collection("rooms")
      .where({
        room_code: roomCode,
        status: _.neq(ROOM_STATUS.SETTLED),
      })
      .count();
    if (!exist.total) return roomCode;
  }
  throw new Error("room code generation failed");
}

async function getMyOpenId() {
  const wxContext = cloud.getWXContext();
  return {
    openid: wxContext.OPENID,
    appid: wxContext.APPID,
    unionid: wxContext.UNIONID,
  };
}

async function createRoom(event) {
  const wxContext = cloud.getWXContext();
  const openid = wxContext.OPENID;
  const bringIn = assertPositiveScore(event.bring_in, "bring_in");
  const profile = normalizeProfile(event);
  const roomCode = await createUniqueRoomCode();
  const now = db.serverDate();

  const roomRes = await db.collection("rooms").add({
    data: {
      room_code: roomCode,
      host_openid: openid,
      status: ROOM_STATUS.WAITING,
      blind_config: {
        sb: Number(event.small_blind || 1),
        bb: Number(event.big_blind || 2),
      },
      button_seat: 1,
      current_max_bet: 0,
      center_pool: [],
      notice_text: "",
      update_time: now,
      create_time: now,
    },
  });

  const playerRes = await db.collection("players").add({
    data: {
      room_id: roomRes._id,
      openid,
      nickname: profile.nickname,
      avatar_url: profile.avatar_url,
      seat_number: 1,
      total_bring_in: bringIn,
      current_score: bringIn,
      round_bet: 0,
      status: PLAYER_STATUS.ACTIVE,
      is_host: true,
      update_time: now,
      create_time: now,
    },
  });

  await db.collection("score_logs").add({
    data: {
      room_id: roomRes._id,
      actor_openid: openid,
      target_openid: openid,
      action_type: "create_room",
      score_delta: bringIn,
      snapshot: {
        total_bring_in: bringIn,
        current_score: bringIn,
      },
      create_time: now,
    },
  });

  return {
    room_id: roomRes._id,
    room_code: roomCode,
    player_id: playerRes._id,
    openid,
  };
}

async function requestJoin(event) {
  const wxContext = cloud.getWXContext();
  const openid = wxContext.OPENID;
  const bringIn = assertPositiveScore(event.bring_in, "bring_in");
  const roomCode = String(event.room_code || "").trim();
  const profile = normalizeProfile(event);

  if (!/^\d{6}$/.test(roomCode)) {
    throw new Error("room_code must be 6 digits");
  }

  const roomQuery = await db
    .collection("rooms")
    .where({
      room_code: roomCode,
      status: _.neq(ROOM_STATUS.SETTLED),
    })
    .limit(1)
    .get();

  if (!roomQuery.data.length) {
    throw new Error("room not found");
  }

  const room = roomQuery.data[0];
  const existingPlayer = await db
    .collection("players")
    .where({
      room_id: room._id,
      openid,
    })
    .limit(1)
    .get();

  if (existingPlayer.data.length) {
    return {
      room_id: room._id,
      room_code: room.room_code,
      player_id: existingPlayer.data[0]._id,
      already_in_room: true,
    };
  }

  const pending = await db
    .collection("join_requests")
    .where({
      room_id: room._id,
      openid,
      status: REQUEST_STATUS.PENDING,
    })
    .limit(1)
    .get();

  if (pending.data.length) {
    return {
      room_id: room._id,
      room_code: room.room_code,
      request_id: pending.data[0]._id,
      pending: true,
    };
  }

  const now = db.serverDate();
  const requestRes = await db.collection("join_requests").add({
    data: {
      room_id: room._id,
      room_code: room.room_code,
      host_openid: room.host_openid,
      openid,
      nickname: profile.nickname,
      avatar_url: profile.avatar_url,
      bring_in: bringIn,
      status: REQUEST_STATUS.PENDING,
      seat_number: null,
      update_time: now,
      create_time: now,
    },
  });

  return {
    room_id: room._id,
    room_code: room.room_code,
    request_id: requestRes._id,
    pending: true,
  };
}

async function nextSeatNumber(roomId, transaction) {
  const query = await transaction
    .collection("players")
    .where({
      room_id: roomId,
    })
    .get();

  const used = query.data.map((player) => player.seat_number);
  for (let i = 1; i <= 9; i += 1) {
    if (!used.includes(i)) return i;
  }
  throw new Error("room is full");
}

async function reviewJoinRequest(event) {
  const wxContext = cloud.getWXContext();
  const openid = wxContext.OPENID;
  const requestId = String(event.request_id || "");
  const approved = Boolean(event.approved);

  if (!requestId) {
    throw new Error("request_id is required");
  }

  return await db.runTransaction(async (transaction) => {
    const requestDoc = await transaction
      .collection("join_requests")
      .doc(requestId)
      .get();
    const request = requestDoc.data;

    if (!request || request.status !== REQUEST_STATUS.PENDING) {
      throw new Error("request is not pending");
    }

    const roomDoc = await transaction
      .collection("rooms")
      .doc(request.room_id)
      .get();
    const room = roomDoc.data;

    if (!room || room.host_openid !== openid) {
      throw new Error("only host can review request");
    }

    const now = db.serverDate();

    if (!approved) {
      await transaction.collection("join_requests").doc(requestId).update({
        data: {
          status: REQUEST_STATUS.REJECTED,
          update_time: now,
        },
      });
      return {
        request_id: requestId,
        approved: false,
      };
    }

    const existingPlayer = await transaction
      .collection("players")
      .where({
        room_id: request.room_id,
        openid: request.openid,
      })
      .limit(1)
      .get();

    let playerId = "";
    let seatNumber = null;

    if (existingPlayer.data.length) {
      const player = existingPlayer.data[0];
      playerId = player._id;
      seatNumber = player.seat_number;
      await transaction.collection("players").doc(player._id).update({
        data: {
          total_bring_in: _.inc(request.bring_in),
          current_score: _.inc(request.bring_in),
          update_time: now,
        },
      });
    } else {
      seatNumber = await nextSeatNumber(request.room_id, transaction);
      const playerRes = await transaction.collection("players").add({
        data: {
          room_id: request.room_id,
          openid: request.openid,
          nickname: request.nickname,
          avatar_url: request.avatar_url,
          seat_number: seatNumber,
          total_bring_in: request.bring_in,
          current_score: request.bring_in,
          round_bet: 0,
          status: PLAYER_STATUS.ACTIVE,
          is_host: false,
          update_time: now,
          create_time: now,
        },
      });
      playerId = playerRes._id;
    }

    await transaction.collection("join_requests").doc(requestId).update({
      data: {
        status: REQUEST_STATUS.APPROVED,
        seat_number: seatNumber,
        player_id: playerId,
        update_time: now,
      },
    });

    await transaction.collection("rooms").doc(request.room_id).update({
      data: {
        notice_text: `${request.nickname} 已加入，带入 ${request.bring_in} 分`,
        update_time: now,
      },
    });

    await transaction.collection("score_logs").add({
      data: {
        room_id: request.room_id,
        actor_openid: openid,
        target_openid: request.openid,
        action_type: "approve_bring_in",
        score_delta: request.bring_in,
        snapshot: {
          seat_number: seatNumber,
        },
        create_time: now,
      },
    });

    return {
      request_id: requestId,
      room_id: request.room_id,
      player_id: playerId,
      seat_number: seatNumber,
      approved: true,
    };
  });
}

async function getRoomSnapshot(event) {
  const roomId = String(event.room_id || "");
  if (!roomId) throw new Error("room_id is required");

  const room = await db.collection("rooms").doc(roomId).get();
  const players = await db
    .collection("players")
    .where({ room_id: roomId })
    .orderBy("seat_number", "asc")
    .get();

  return {
    room: room.data,
    players: players.data,
  };
}

exports.main = async (event) => {
  switch (event.type) {
    case "getMyOpenId":
      return await getMyOpenId();
    case "createRoom":
      return await createRoom(event);
    case "requestJoin":
      return await requestJoin(event);
    case "reviewJoinRequest":
      return await reviewJoinRequest(event);
    case "getRoomSnapshot":
      return await getRoomSnapshot(event);
    default:
      throw new Error("unknown roomService type");
  }
};
