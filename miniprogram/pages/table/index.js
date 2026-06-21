var cloudClient = require("../../utils/cloudClient");

Page({
  data: {
    roomId: "",
    openid: "",
    room: null,
    players: [],
    seats: [],
    pendingRequests: [],
    isHost: false,
    centerTotal: 0,
    loading: true,
  },

  roomWatcher: null,
  playerWatcher: null,
  requestWatcher: null,

  onLoad: function (options) {
    var roomId = options.roomId || options.room_id || "";
    if (!roomId) {
      wx.showToast({
        title: "缺少房间信息",
        icon: "none",
      });
      return;
    }
    this.setData({ roomId: roomId });
    this.initPage(roomId);
  },

  onUnload: function () {
    this.closeWatchers();
  },

  initPage: function (roomId) {
    var page = this;
    wx.showLoading({ title: "加载中" });

    cloudClient
      .callFunction({
        name: "roomService",
        data: {
          type: "getMyOpenId",
        },
      })
      .then(function (openRes) {
        page.setData({
          openid: openRes.result.openid,
        });
        return page.loadSnapshot(roomId);
      })
      .then(function () {
        page.watchRoom(roomId);
        page.watchPlayers(roomId);
        page.watchRequests(roomId);
        wx.hideLoading();
      })
      .catch(function (err) {
        console.error("加载失败", err);
        wx.hideLoading();
        wx.showToast({
          title: "加载失败",
          icon: "none",
        });
      });
  },

  loadSnapshot: function (roomId) {
    var page = this;
    return cloudClient
      .callFunction({
        name: "roomService",
        data: {
          type: "getRoomSnapshot",
          room_id: roomId,
        },
      })
      .then(function (res) {
        page.applyRoom(res.result.room);
        page.applyPlayers(res.result.players);
        page.setData({ loading: false });
      });
  },

  watchRoom: function (roomId) {
    var page = this;
    cloudClient.database().then(function (db) {
      page.roomWatcher = db
        .collection("rooms")
        .doc(roomId)
        .watch({
          onChange: function (snapshot) {
            var room = snapshot.docs && snapshot.docs[0];
            if (room) page.applyRoom(room);
          },
          onError: function () {
            wx.showToast({
              title: "房间同步中断",
              icon: "none",
            });
          },
        });
    });
  },

  watchPlayers: function (roomId) {
    var page = this;
    cloudClient.database().then(function (db) {
      page.playerWatcher = db
        .collection("players")
        .where({ room_id: roomId })
        .orderBy("seat_number", "asc")
        .watch({
          onChange: function (snapshot) {
            page.applyPlayers(snapshot.docs || []);
          },
          onError: function () {
            wx.showToast({
              title: "玩家同步中断",
              icon: "none",
            });
          },
        });
    });
  },

  watchRequests: function (roomId) {
    var page = this;
    cloudClient.database().then(function (db) {
      page.requestWatcher = db
        .collection("join_requests")
        .where({
          room_id: roomId,
          status: "pending",
        })
        .watch({
          onChange: function (snapshot) {
            page.setData({
              pendingRequests: snapshot.docs || [],
            });
          },
          onError: function () {
            wx.showToast({
              title: "申请同步中断",
              icon: "none",
            });
          },
        });
    });
  },

  applyRoom: function (room) {
    var centerPool = Array.isArray(room.center_pool) ? room.center_pool : [];
    var centerTotal = 0;
    for (var i = 0; i < centerPool.length; i += 1) {
      centerTotal += Number(centerPool[i].amount || 0);
    }
    this.setData({
      room: room,
      centerTotal: centerTotal,
      isHost: room.host_openid === this.data.openid,
    });
  },

  applyPlayers: function (players) {
    var seats = [];
    for (var i = 1; i <= 9; i += 1) {
      var player = null;
      for (var j = 0; j < players.length; j += 1) {
        if (players[j].seat_number === i) {
          player = players[j];
          break;
        }
      }
      seats.push({
        seatNumber: i,
        player: player,
      });
    }
    this.setData({
      players: players,
      seats: seats,
    });
  },

  copyRoomCode: function () {
    if (!this.data.room) return;
    wx.setClipboardData({
      data: this.data.room.room_code,
      success: function () {
        wx.showToast({ title: "已复制" });
      },
    });
  },

  approveRequest: function (e) {
    this.reviewRequest(e.currentTarget.dataset.id, true);
  },

  rejectRequest: function (e) {
    this.reviewRequest(e.currentTarget.dataset.id, false);
  },

  reviewRequest: function (requestId, approved) {
    wx.showLoading({ title: approved ? "同意中" : "拒绝中" });
    cloudClient
      .callFunction({
        name: "roomService",
        data: {
          type: "reviewJoinRequest",
          request_id: requestId,
          approved: approved,
        },
      })
      .then(function () {
        wx.hideLoading();
        wx.showToast({
          title: approved ? "已同意" : "已拒绝",
        });
      })
      .catch(function (err) {
        console.error("操作失败", err);
        wx.hideLoading();
        wx.showToast({
          title: "操作失败",
          icon: "none",
        });
      });
  },

  closeWatchers: function () {
    if (this.roomWatcher) this.roomWatcher.close();
    if (this.playerWatcher) this.playerWatcher.close();
    if (this.requestWatcher) this.requestWatcher.close();
    this.roomWatcher = null;
    this.playerWatcher = null;
    this.requestWatcher = null;
  },
});
