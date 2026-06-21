var cloudClient = require("../../utils/cloudClient");

Page({
  data: {
    mode: "create",
    roomCode: "",
    bringIn: "",
    nickname: "",
    avatarUrl: "",
    waiting: false,
    waitingText: "",
    pendingRoomId: "",
    pendingRequestId: "",
  },

  requestWatcher: null,

  onUnload: function () {
    this.closeRequestWatcher();
  },

  setMode: function (e) {
    this.setData({
      mode: e.currentTarget.dataset.mode,
    });
  },

  onRoomCodeInput: function (e) {
    this.setData({
      roomCode: e.detail.value.replace(/\D/g, "").slice(0, 6),
    });
  },

  onBringInInput: function (e) {
    this.setData({
      bringIn: e.detail.value.replace(/\D/g, ""),
    });
  },

  onNicknameInput: function (e) {
    this.setData({
      nickname: e.detail.value.slice(0, 24),
    });
  },

  pickProfile: function () {
    var page = this;
    if (page.data.nickname) return Promise.resolve(true);

    return wx
      .getUserProfile({
        desc: "用于展示记分玩家信息",
      })
      .then(function (res) {
        page.setData({
          nickname: res.userInfo.nickName || "记分玩家",
          avatarUrl: res.userInfo.avatarUrl || "",
        });
        return true;
      })
      .catch(function () {
        wx.showToast({
          title: "需要玩家昵称",
          icon: "none",
        });
        return false;
      });
  },

  validateBringIn: function () {
    var bringIn = Number(this.data.bringIn);
    if (!Number.isFinite(bringIn) || bringIn <= 0) {
      wx.showToast({
        title: "填写带入分数",
        icon: "none",
      });
      return false;
    }
    return true;
  },

  createRoom: function () {
    var page = this;
    if (!page.validateBringIn()) return;

    page.pickProfile().then(function (ok) {
      if (!ok) return;

      wx.showLoading({ title: "创建中" });
      cloudClient
        .callFunction({
          name: "roomService",
          data: {
            type: "createRoom",
            bring_in: Number(page.data.bringIn),
            nickname: page.data.nickname,
            avatar_url: page.data.avatarUrl,
          },
        })
        .then(function (res) {
          if (!res.result || res.result.success === false) {
            throw new Error((res.result && res.result.errMsg) || "createRoom failed");
          }

          wx.hideLoading();
          wx.redirectTo({
            url: "/pages/table/index?roomId=" + res.result.room_id,
          });
        })
        .catch(function (err) {
          wx.hideLoading();
          page.showCloudError(err, "创建失败");
        });
    });
  },

  requestJoin: function () {
    var page = this;
    if (!/^\d{6}$/.test(page.data.roomCode)) {
      wx.showToast({
        title: "填写6位房间号",
        icon: "none",
      });
      return;
    }
    if (!page.validateBringIn()) return;

    page.pickProfile().then(function (ok) {
      if (!ok) return;

      wx.showLoading({ title: "提交中" });
      cloudClient
        .callFunction({
          name: "roomService",
          data: {
            type: "requestJoin",
            room_code: page.data.roomCode,
            bring_in: Number(page.data.bringIn),
            nickname: page.data.nickname,
            avatar_url: page.data.avatarUrl,
          },
        })
        .then(function (res) {
          wx.hideLoading();

          if (res.result.already_in_room) {
            wx.redirectTo({
              url: "/pages/table/index?roomId=" + res.result.room_id,
            });
            return;
          }

          page.setData({
            waiting: true,
            waitingText: "等待房主同意",
            pendingRoomId: res.result.room_id,
            pendingRequestId: res.result.request_id,
          });
          page.watchRequest(res.result.request_id, res.result.room_id);
        })
        .catch(function (err) {
          wx.hideLoading();
          page.showCloudError(err, "提交失败");
        });
    });
  },

  watchRequest: function (requestId, roomId) {
    var page = this;
    page.closeRequestWatcher();
    cloudClient.database().then(function (db) {
      page.requestWatcher = db
        .collection("join_requests")
        .doc(requestId)
        .watch({
          onChange: function (snapshot) {
            var doc = snapshot.docs && snapshot.docs[0];
            if (!doc) return;
            if (doc.status === "approved") {
              page.closeRequestWatcher();
              wx.redirectTo({
                url: "/pages/table/index?roomId=" + roomId,
              });
            }
            if (doc.status === "rejected") {
              page.closeRequestWatcher();
              page.setData({
                waiting: false,
                waitingText: "",
                pendingRoomId: "",
                pendingRequestId: "",
              });
              wx.showToast({
                title: "房主已拒绝",
                icon: "none",
              });
            }
          },
          onError: function () {
            wx.showToast({
              title: "监听失败，请重试",
              icon: "none",
            });
          },
        });
    });
  },

  closeRequestWatcher: function () {
    if (this.requestWatcher) {
      this.requestWatcher.close();
      this.requestWatcher = null;
    }
  },

  cancelWaiting: function () {
    this.closeRequestWatcher();
    this.setData({
      waiting: false,
      waitingText: "",
      pendingRoomId: "",
      pendingRequestId: "",
    });
  },

  showCloudError: function (err, fallback) {
    console.error(fallback, err);
    var rawMessage =
      (err && err.result && err.result.errMsg) ||
      (err && err.errMsg) ||
      (err && err.message) ||
      fallback;
    var message = rawMessage.indexOf("Environment not found") >= 0 ? "先配置云环境" : rawMessage;
    wx.showModal({
      title: fallback,
      content: message.slice(0, 480),
      showCancel: false,
    });
  },
});
