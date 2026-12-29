#ifndef SVT_INFERENCE_H
#define SVT_INFERENCE_H
#include <stdint.h>
#include <stddef.h>
#ifdef __cplusplus
extern "C" {
#endif

// One handle per model. Calls are serial except for cancel. Strings are UTF-8.
// A nonzero status indicates failure; copy the error before the next operation.
// The prompt is a JSON array of {role,content} messages. ABI version is 1.
// generate blocks until callbacks finish. A chunk may split a UTF-8 sequence.
// Return zero from the callback to cancel; no pointers are retained after return.
typedef int32_t (*svt_emit)(void *context, const uint8_t *bytes, size_t count);
uint32_t svt_abi(void);
const char *svt_info(void); // static build and component description
void *svt_create(void);
int32_t svt_load(void *model, const char *path);
int32_t svt_configure(void *model, uint32_t max_tokens, float temperature);
int32_t svt_generate(void *model, const char *prompt, svt_emit emit, void *context);
void svt_cancel(void *model);
const char *svt_error(void *model);
void svt_unload(void *model); // frees handle
#ifdef __cplusplus
}
#endif
#endif
