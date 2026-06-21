var cloudConfig = require("./utils/cloudClient");

App({
  onLaunch: function () {
    this.globalData = {
      env: cloudConfig.CLOUD_ENV,
    };

    if (!wx.cloud) {
      console.error("当前基础库不支持云开发，请使用 2.2.3 或以上基础库");
      return;
    }

    wx.cloud.init({
      env: {
        database: this.globalData.env,
        functions: this.globalData.env,
        storage: this.globalData.env,
      },
      traceUser: true,
    });
  },
});
