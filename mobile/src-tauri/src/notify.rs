// NotifyService.listen in Kotlin: the background service runs in a process without Tauri, so it reads the saved link itself.
use crate::link::{Link, LinkError};
use jni::objects::{JObject, JString};
use jni::sys::{jlong, jstring};
use jni::JNIEnv;
use std::path::Path;

#[no_mangle]
pub extern "system" fn Java_com_deskpanel_mobile_NotifyService_listen(
    mut env: JNIEnv,
    _: JObject,
    file: JString,
    after: jlong,
) -> jstring {
    let Ok(file) = env.get_string(&file).map(String::from) else {
        return std::ptr::null_mut();
    };
    // Read again every time: the app may have paired anew or found the computer at another address.
    let news = Link::load(Path::new(&file))
        .ok_or(LinkError::Revoked)
        .and_then(|l| l.listen(after));
    let text = news.unwrap_or_else(|e| {
        match e {
            LinkError::Away => "away",
            LinkError::Revoked => "revoked",
            _ => "failed",
        }
        .to_string()
    });
    env.new_string(text)
        .map_or(std::ptr::null_mut(), |s| s.into_raw())
}
