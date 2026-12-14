use serde_json::Value;

const PREFIX: &str = "dpapi:v1:";
const INVALID: &str = "无法解密 API 密钥，请使用原 Windows 用户或重新填写密钥";

#[cfg(windows)]
fn transform(input: &[u8], encrypt: bool) -> Result<Vec<u8>, String> {
    use std::ptr::{null, null_mut};
    use windows_sys::Win32::{
        Foundation::LocalFree,
        Security::Cryptography::{
            CryptProtectData, CryptUnprotectData, CRYPTPROTECT_UI_FORBIDDEN, CRYPT_INTEGER_BLOB,
        },
    };
    let source = CRYPT_INTEGER_BLOB {
        cbData: input.len().try_into().map_err(|_| "密钥过长")?,
        pbData: input.as_ptr().cast_mut(),
    };
    let mut output = CRYPT_INTEGER_BLOB::default();
    let flags = CRYPTPROTECT_UI_FORBIDDEN;
    unsafe {
        let ok = if encrypt {
            CryptProtectData(&source, null(), null(), null(), null(), flags, &mut output)
        } else {
            CryptUnprotectData(&source, null_mut(), null(), null(), null(), flags, &mut output)
        };
        if ok == 0 || output.pbData.is_null() {
            return Err(if encrypt {
                "Windows 无法加密 API 密钥，已取消保存".into()
            } else {
                INVALID.into()
            });
        }
        let bytes = std::slice::from_raw_parts_mut(output.pbData, output.cbData as usize);
        let result = bytes.to_vec();
        for byte in bytes {
            std::ptr::write_volatile(byte, 0);
        }
        LocalFree(output.pbData.cast());
        Ok(result)
    }
}

#[cfg(not(windows))]
fn transform(_: &[u8], _: bool) -> Result<Vec<u8>, String> {
    Err("此平台暂不支持安全保存 API 密钥，请使用免密钥模型".into())
}

pub fn protect(key: &str) -> Result<String, String> {
    if key.is_empty() {
        return Ok(String::new());
    }
    let encrypted = transform(key.as_bytes(), true)?;
    Ok(format!("{PREFIX}{}", hex::encode(encrypted)))
}

pub fn reveal(stored: &str) -> Result<String, String> {
    if stored.is_empty() {
        return Ok(String::new());
    }
    let encoded = stored.strip_prefix(PREFIX).ok_or(INVALID)?;
    let encrypted = hex::decode(encoded).map_err(|_| INVALID)?;
    String::from_utf8(transform(&encrypted, false)?).map_err(|_| INVALID.into())
}

pub fn migrate(key: &str) -> Result<String, String> {
    if key.starts_with(PREFIX) {
        return Ok(key.to_owned());
    }
    protect(key)
}

pub fn map_keys(
    value: &mut Value,
    convert: fn(&str) -> Result<String, String>,
) -> Result<bool, String> {
    let mut changed = false;
    match value {
        Value::Object(fields) => {
            for (name, field) in fields {
                if name == "apiKey" || name == "api_key" {
                    if let Value::String(key) = field {
                        let converted = convert(key)?;
                        changed |= converted != *key;
                        *key = converted;
                    } else if !field.is_null() {
                        return Err("API 密钥字段类型错误".into());
                    }
                } else {
                    changed |= map_keys(field, convert)?;
                }
            }
        }
        Value::Array(items) => {
            for item in items {
                changed |= map_keys(item, convert)?;
            }
        }
        _ => {}
    }
    Ok(changed)
}

#[cfg(all(test, windows))]
mod tests {
    use super::*;

    #[test]
    fn current_user_roundtrip_and_invalid_ciphertext() {
        let original = "fixture 密钥/🔐";
        let first = protect(original).unwrap();
        assert_ne!(first, protect(original).unwrap());
        assert_eq!(reveal(&first).unwrap(), original);
        assert_eq!(migrate(&first).unwrap(), first);
        assert!(reveal(original).is_err());
        assert!(reveal("dpapi:v1:112233").is_err());
        assert!(reveal(&first[..first.len() - 12]).is_err());
        assert_eq!(protect("").unwrap(), "");
        assert_eq!(reveal("").unwrap(), "");
    }
}
